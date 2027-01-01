const test = require('node:test');
const assert = require('node:assert/strict');
const {normalizarDataNascimento, aniversarioNoPeriodo} = require('../dist/services/customerBirthday');
const now = new Date('2026-12-30T21:00:00Z');
test('normaliza dia/mês/ano e rejeita datas inexistentes, futuras ou incompletas',()=>{
  assert.equal(normalizarDataNascimento('29/02/2000',now),'2000-02-29');
  for(const date of ['2001-02-29','2027-01-01','01/02','30/02/2000','1899-12-30',123]) assert.equal(normalizarDataNascimento(date,now),undefined);
});
test('segmenta aniversários pelo calendário de Brasília, sem confundir ano de nascimento',()=>{
  assert.equal(aniversarioNoPeriodo('1990-12-30','day',now),true);
  assert.equal(aniversarioNoPeriodo('1990-12-01','month',now),true);
  assert.equal(aniversarioNoPeriodo('1990-12-01','day',now),false);
  assert.equal(aniversarioNoPeriodo('1990-12-30','day',new Date('2026-12-31T01:00:00Z')),true);
});
