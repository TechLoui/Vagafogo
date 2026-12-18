import { digits, FiscalError, str } from './fiscalDocument';

export type ReferenciaCatalogo = {
  codigo: string; descricao: string; centavos: number; unidade: string; ncm: string; origem: string; cfop: string;
  cest: string; csosn: string; pis: string; cofins: string; perfil: 'trilha' | 'brunch' | 'balcao';
};
const norm = (v: string) => v.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const MAX = 650_000;

export function lerCatalogoCPlug(input: unknown) {
  if (typeof input !== 'string' || input.length > MAX) throw new FiscalError('Escolha o CSV de produtos do CPlug, com até 650 KB.');
  const csv = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [], value = '', quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (c === '"') {
      if (quoted && csv[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && c === ',') {
      row.push(value); value = '';
    } else if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && csv[i + 1] === '\n') i++;
      row.push(value); rows.push(row); row = []; value = '';
    } else value += c;
  }
  if (quoted) throw new FiscalError('O CSV veio com uma aspa sem fechamento. Exporte o relatório novamente no CPlug.');
  if (row.length || value) rows.push([...row, value]);
  const head = rows.shift()?.map(norm);
  for (const [index, col] of [[0, 'codigo'], [1, 'nome'], [3, 'valor'], [4, 'disponivel para venda'],
    [15, 'simbolo'], [16, 'codigo'], [20, 'codigo'], [30, 'grupo tributario icms'],
    [33, 'grupo tributario pis'], [35, 'grupo tributario cofins']] as const) {
    if (head?.[index] !== col) throw new FiscalError('O layout do CSV não é o relatório de produtos do CPlug com os campos fiscais.');
  }
  if (rows.length > 600) throw new FiscalError('O catálogo aceita até 600 linhas do relatório de produtos.');
  const itens = new Map<string, ReferenciaCatalogo>();
  for (const r of rows) {
    const codigo = str(r[0], 40), descricao = str(r[1]);
    if (r.length < 36 || !codigo || !descricao || norm(r[4]) !== 'sim') continue;
    if (itens.has(codigo)) throw new FiscalError('Há códigos duplicados no CSV. Revise o cadastro antes de importar.');
    const preco = r[3].trim().replace(/\./g, '').replace(',', '.');
    const centavos = /^\d+(?:\.\d{1,2})?$/.test(preco) ? Math.round(Number(preco) * 100) : 0;
    const categoria = norm(descricao);
    itens.set(codigo, { codigo, descricao, centavos: Math.min(centavos || 0, 1_000_000_000), unidade: str(r[15], 6).toUpperCase(),
      ncm: digits(r[16]).slice(0, 8), origem: digits(r[18]).slice(0, 1), cfop: digits(r[20]).slice(0, 4), cest: digits(r[22]).slice(0, 7),
      csosn: digits(r[30]).slice(0, 3), pis: digits(r[33]).slice(0, 2), cofins: digits(r[35]).slice(0, 2),
      perfil: /^trilha\b/.test(categoria) ? 'trilha' : /^brunch\b/.test(categoria) ? 'brunch' : 'balcao' });
  }
  if (!itens.size) throw new FiscalError('Nenhum produto disponível para venda foi encontrado nesse arquivo.');
  return [...itens.values()].sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR'));
}
