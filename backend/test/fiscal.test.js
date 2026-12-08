const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { fiscalRouter, consultarNotasDev } = require('../dist/server/fiscal');

test('rotas fiscais negam acesso sem autenticação, inclusive documentos', async () => {
  const app = express(); app.use('/crm/fiscal', fiscalRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    for (const path of ['status', 'notas', 'saldo', 'prontidao', 'notas/1/xml']) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/crm/fiscal/${path}`);
      assert.equal(response.status, 401, path);
      assert.equal((await response.json()).code, 'AUTH_REQUIRED');
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('proxy mantém segredo no servidor, isola empresa e recusa redirecionamento', async () => {
  const originalFetch = global.fetch;
  const oldKey = process.env.NOTAS_DEV_API_KEY, oldEmpresa = process.env.NOTAS_DEV_EMPRESA_ID;
  try {
    delete process.env.NOTAS_DEV_API_KEY;
    await assert.rejects(() => consultarNotasDev('/saldo'), /NOTAS_DEV_NOT_CONFIGURED/);
    process.env.NOTAS_DEV_API_KEY = 'nmcp_test_fixture'; process.env.NOTAS_DEV_EMPRESA_ID = 'empresa-fixture';
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://notas.dev/v1/saldo');
      assert.equal(options.headers.Authorization, 'Bearer nmcp_test_fixture');
      assert.equal(options.headers['X-Empresa-Id'], 'empresa-fixture');
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal);
      return new Response('{}');
    };
    assert.equal((await consultarNotasDev('/saldo')).status, 200);
  } finally {
    global.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.NOTAS_DEV_API_KEY; else process.env.NOTAS_DEV_API_KEY = oldKey;
    if (oldEmpresa === undefined) delete process.env.NOTAS_DEV_EMPRESA_ID; else process.env.NOTAS_DEV_EMPRESA_ID = oldEmpresa;
  }
});
