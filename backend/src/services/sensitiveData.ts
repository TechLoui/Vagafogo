const blocked = new Set([
  'creditcard', 'creditcardholderinfo', 'creditcardtoken', 'cardnumber', 'cardholder',
  'card', 'cardtoken', 'cvv', 'ccv', 'cvc', 'securitycode', 'expiry', 'expirymonth', 'expiryyear',
  'cartao', 'cartaonumero', 'cartaonome', 'cartaovalidade', 'cartaocvv',
  'cartaotitularnomecompleto', 'cartaotitularnascimento', 'titular', 'validade',
  'cardholdername', 'num', 'holder', 'exp', 'validity', 'security',
]);
const normalized = (key: string) => key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
export function contemDadosCartao(value: unknown, depth = 0): boolean {
  if (depth > 40) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(item => contemDadosCartao(item, depth + 1));
  return Object.entries(value).some(([key, item]) => blocked.has(normalized(key))
    || (depth === 0 && normalized(key) === 'numero') || contemDadosCartao(item, depth + 1));
}
export function removerDadosCartao(value: unknown, depth = 0): unknown {
  if (depth > 40) return null;
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(item => removerDadosCartao(item, depth + 1));
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !blocked.has(normalized(key)) && !(depth === 0 && normalized(key) === 'numero'))
    .map(([key, item]) => [key, removerDadosCartao(item, depth + 1)]));
}

export function urlPagamentoAsaas(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'asaas.com' || url.hostname.endsWith('.asaas.com'))
      && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}
