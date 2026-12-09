const test = require('node:test');
const assert = require('node:assert/strict');
const { contemDadosCartao, removerDadosCartao, urlPagamentoAsaas } = require('../dist/services/sensitiveData');
test('remove cartão e aliases em estruturas aninhadas, preservando dados da reserva', () => {
  const source = { nome: 'Visitante', cpf: 'documento', valor: 200, numero: 'segredo', formaPagamento: 'PIX', endereco: { numero: '12' }, participantes: [{ nome: 'Pessoa', card_number: 'segredo', CVV: 'segredo' }], creditCard: { number: 'segredo' } };
  assert.equal(contemDadosCartao(source), true);
  assert.deepEqual(removerDadosCartao(source), { nome: 'Visitante', cpf: 'documento', valor: 200, formaPagamento: 'PIX', endereco: { numero: '12' }, participantes: [{ nome: 'Pessoa' }] });
  assert.ok('creditCard' in source);
  const when = new Date(); assert.equal(removerDadosCartao({ when }).when, when);
});
test('permite apenas links HTTPS do Asaas, sem credenciais embutidas', () => {
  assert.equal(urlPagamentoAsaas('https://www.asaas.com/i/example'), 'https://www.asaas.com/i/example');
  for (const url of ['javascript:alert(1)', 'http://asaas.com/i/example', 'https://asaas.com.attacker.test', 'https://attacker.test', 'https://name:secret@www.asaas.com/i/example', undefined]) assert.equal(urlPagamentoAsaas(url), null);
});
