const test = require('node:test');
const assert = require('node:assert/strict');
const firebase = require('../dist/services/firebaseAdmin');
const {criarCampanhaWhatsapp} = require('../dist/services/whatsappCampaigns');

test('campanha de aniversário inclui apenas a data correta com autorização e respeita recusas', async () => {
 const today = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());
 const birthday = `1990-${today.slice(5)}`;
 const rows = new Map();
 const reservation = (telefone, extra = {}) => ({nome:'Pessoa de teste', telefone, data:today, status:'pago', dataNascimento:birthday, ...extra});
 rows.set('reservas/a',reservation('62911111111',{whatsappMarketingOptIn:true}));
 rows.set('reservas/b',reservation('62922222222',{whatsappMarketingOptIn:true, dataNascimento:`1990-${today.slice(5,7)==='01'?'02':'01'}-01`}));
 rows.set('reservas/c',reservation('62933333333',{whatsappMarketingOptIn:false,whatsappMarketingOptInAtualizadoEm:new Date()}));
 rows.set('reservas/d',reservation('62944444444'));
 rows.set('reservas/e',reservation('62955555555',{whatsappMarketingOptIn:true}));
 rows.set('crm_whatsapp_contatos/5562955555555',{telefone:'5562955555555',marketingOptIn:false});
 const db = {
  collection(name) {return {
   async get() {return {docs:[...rows].filter(([key])=>key.startsWith(name+'/') && !key.slice(name.length+1).includes('/')).map(([key,value])=>({id:key.split('/').at(-1),data:()=>value}))};},
   doc(id='campaign') {const path=name+'/'+id;return {id,firestore:db,collection:(child)=>db.collection(path+'/'+child),async set(data,options){rows.set(path,{...(options?.merge?rows.get(path):{}),...data});},async update(data){rows.set(path,{...rows.get(path),...data});}};}
  };},
  batch() {const writes=[];return {set:(...args)=>writes.push(args),async commit(){for(const [ref,data,options] of writes) await ref.set(data,options);}};},
 };
 const original = firebase.obterFirestoreAdmin;
 firebase.obterFirestoreAdmin = () => db;
 try {
  const result = await criarCampanhaWhatsapp({nome:'Aniversário teste',segmento:'birthdayToday',variacoes:['Olá, {nome}!']},{uid:'test'});
  assert.equal(result.publicoElegivel,1);
  assert.equal(result.semConsentimento,1);
  const recipients=[...rows].filter(([key])=>key.startsWith('crm_campanhas/campaign/destinatarios/'));
  assert.equal(recipients.length,1);
  assert.equal(recipients[0][1].dataNascimento,birthday);
  assert.equal(recipients[0][1].consentimentoStatus,'sim');
 } finally {firebase.obterFirestoreAdmin=original;}
});
