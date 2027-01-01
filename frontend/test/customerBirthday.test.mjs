import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizarDataNascimento, aniversarioNoPeriodo} from '../src/utils/customerBirthday.ts';
test('datas de nascimento válidas e aniversário no calendário local',()=>{
 const now = new Date('2026-12-31T01:00:00Z');
 assert.equal(normalizarDataNascimento('29/02/2000',now),'2000-02-29');
 assert.equal(normalizarDataNascimento('2001-02-29',now),undefined);
 assert.equal(normalizarDataNascimento('2027-01-01',now),undefined);
 assert.equal(aniversarioNoPeriodo('1990-12-30','day',now),true);
});
