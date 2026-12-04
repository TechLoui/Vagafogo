const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/services/emailService.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;
const CODE = '52cddcbf-3cbd-4323-ad19-ac47d40dbca0';
const payload = () => ({ codigoReserva: CODE, nome: 'Cliente sintético', email: 'synthetic@example.test',
  atividade: 'Brunch', data: '2099-12-06', horario: '13:00', participantes: 2, valor: 320 });

function fixture(messages = {}, { missingLayout = false } = {}) {
  const sent = [];
  const transport = { async verify() {}, async sendMail(value) { sent.push(value); return { messageId: 'synthetic-local-only' }; }, close() {} };
  const firestore = { doc: (_db, collection, id) => ({ collection, id }), async getDoc(ref) {
    assert.equal(ref.collection, 'configuracoes');
    assert.ok(['email', 'mensagens'].includes(ref.id));
    return { exists: () => true, data: () => ref.id === 'email' ? { ativo: true } : messages };
  } };
  const context = vm.createContext({ exports: {}, __dirname: path.join(__dirname, '../src/services'),
    process: { env: { EMAIL_CONFIRMATION_ENABLED: 'true', EMAIL_PROVIDER: 'smtp', SMTP_USER: 'synthetic@example.test', SMTP_PASS: 'local-fixture-only' },
      cwd: () => path.resolve(__dirname, '..') },
    console: { log() {}, warn() {}, error() {} },
    require(name) {
      if (name === 'nodemailer') return { createTransport: () => transport };
      if (name === 'firebase/firestore') return firestore;
      if (name === './firebase') return { db: {} };
      if (name === 'path') return path;
      if (name === 'fs') return missingLayout ? { existsSync: () => false } : fs;
      throw Error('Unapproved dependency in email fixture: ' + name);
    },
    async fetch() { assert.fail('No provider or network request is allowed'); },
    setTimeout() { assert.fail('No retry timer or SMTP connection is allowed'); }, clearTimeout() {},
  });
  vm.runInContext(compiled, context);
  return { email: context.exports, sent };
}
const assertNoCode = (message) => {
  assert.doesNotMatch(JSON.stringify(message), new RegExp(CODE + '|codigoReserva|c[oó]digo(?: da reserva)?', 'i'));
};

test('default confirmation text and HTML omit the booking code and preserve the internal payload', async () => {
  const f = fixture(), input = payload(), original = { ...input };
  assert.equal((await f.email.enviarEmailConfirmacao(input)).enviado, true);
  assert.equal(f.sent.length, 1);
  assertNoCode(f.sent[0]);
  assert.match(f.sent[0].text, /Brunch/);
  assert.match(f.sent[0].text, /06\/12\/2099/);
  assert.match(f.sent[0].text, /13:00/);
  assert.match(f.sent[0].text, /Participantes: 2/);
  assert.match(f.sent[0].text, /320,00/);
  assert.deepEqual(input, original, 'The reservation identifier remains available internally');
});

test('configured confirmation removes legacy code rows and code tokens without removing unrelated subject/body content', async () => {
  const f = fixture({ assuntoConfirmacaoEmail: 'Confirmação especial {codigoReserva}', mensagemConfirmacaoEmail:
    'Olá, {nome}!\r\n\r\nCódigo da reserva: {codigoReserva}\r\n* CODIGO DA RESERVA: {{ codigoReserva }}\r\n'
    + `Código: ${CODE}\r\nAtividade: {atividade}\r\nData: {datareserva}\r\nHorário: {horario}\r\n`
    + 'Participantes: {participantes}\r\nObservação especial: chegar com antecedência.\r\nReferência interna {codigoReserva}\r\nValor: {valor}' });
  await f.email.enviarEmailConfirmacao(payload());
  const message = f.sent[0];
  assertNoCode(message);
  assert.equal(message.subject, 'Confirmação especial');
  for (const expected of ['Olá, Cliente sintético!', 'Brunch', '06/12/2099', '13:00', 'Participantes: 2', 'Observação especial: chegar com antecedência.', 'Valor:']) {
    assert.ok(message.text.includes(expected), 'Unrelated confirmation details must be preserved: ' + expected);
  }
});

test('whitespace panel body uses the HTML fallback without a code, including when the shared HTML layout is unavailable', async () => {
  for (const missingLayout of [false, true]) {
    const f = fixture({ mensagemConfirmacaoEmail: '   ' }, { missingLayout });
    await f.email.enviarEmailConfirmacao(payload());
    assertNoCode(f.sent[0]);
    assert.match(f.sent[0].html, /Brunch/);
    assert.match(f.sent[0].html, /06\/12\/2099/);
    assert.match(f.sent[0].html, /13:00/);
  }
});

test('a confirmation made only of the old code falls back to useful booking details', async () => {
  const f = fixture({ assuntoConfirmacaoEmail: 'Código da reserva: {codigoReserva}', mensagemConfirmacaoEmail: 'Código da reserva: {codigoReserva}' });
  await f.email.enviarEmailConfirmacao(payload());
  assertNoCode(f.sent[0]);
  assert.equal(f.sent[0].subject, 'Confirmacao de Reserva - Vagafogo');
  assert.match(f.sent[0].html, /Brunch/);
});

test('custom administrative emails retain their original subject and body, including unrelated reservation references', async () => {
  const f = fixture(), message = { to: 'synthetic@example.test', subject: 'Anotação interna ' + CODE, message: 'Código da reserva: ' + CODE };
  await f.email.enviarEmailPersonalizado(message);
  assert.equal(f.sent[0].subject, message.subject);
  assert.equal(f.sent[0].text, message.message);
  assert.ok(f.sent[0].html.includes(CODE));
});
