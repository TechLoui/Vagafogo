import { createHash } from 'crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { obterFirestoreAdmin } from './firebaseAdmin';
import { enviarMensagemTransacionalPeloAgente } from './agentTransactionalWhatsapp';
import { reservaEstaConfirmada } from './reservaStatus';
import type { ResultadoEnvio } from './whatsapp';

type Data = Record<string, any>;
type Dependencies = { db?: Firestore; now?: () => Date; send?: typeof enviarMensagemTransacionalPeloAgente };
const TIMEZONE = 'America/Sao_Paulo';
export const TEMPLATE_AGRADECIMENTO_VISITA = 'Olá, {nome}! 🌿 Sou a Jatobá, da Fazenda Vagafogo.\n\nObrigada pela visita de hoje! Esperamos que você e seu grupo tenham aproveitado os sabores, a natureza e os bons momentos por aqui.\n\nFoi uma alegria receber vocês. Quando quiserem voltar, estaremos por aqui! 💚';
let running = false;
let timer: NodeJS.Timeout | null = null;
const dateKey = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(date);
const phone = (value: unknown) => {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  if (digits.length === 12 && digits.startsWith('55') && /[6-9]/.test(digits[4])) digits = `${digits.slice(0, 4)}9${digits.slice(4)}`;
  return /^55\d{10,11}$/.test(digits) ? digits : '';
};
const visitDate = (value: unknown) => {
  const raw = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  return br ? `${br[3]}-${br[2]}-${br[1]}` : '';
};
const millis = (value: any) => value?.toMillis?.() ?? (value instanceof Date ? value.getTime() : 0);
const minutes = (date: Date) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return Number(parts.find((part) => part.type === 'hour')?.value) * 60 + Number(parts.find((part) => part.type === 'minute')?.value);
};
export const horarioAgradecimento = (config: Data) => /^([01]\d|2[0-3]):[0-5]\d$/.test(config.horarioAgradecimentoVisita ?? '') ? config.horarioAgradecimentoVisita as string : '17:30';
export const dentroDoHorarioAgradecimento = (now: Date, config: Data = {}) => {
  const [hour, minute] = horarioAgradecimento(config).split(':').map(Number);
  const current = minutes(now);
  return config.agradecimentoVisitaAtivo !== false && current >= hour * 60 + minute && current < 22 * 60;
};
export const reservaElegivelAgradecimento = (reservation: Data, today: string) =>
  visitDate(reservation.data ?? reservation.Data) === today
  && reservaEstaConfirmada({ status: reservation.status ?? reservation.Status, confirmada: reservation.confirmada })
  && !reservation.cancelada && !reservation.excluida && !reservation.teste && !reservation.sandbox
  && !reservation.whatsappOptOut && Boolean(phone(reservation.telefone ?? reservation.Telefone));

export const montarAgradecimentoVisita = (reservation: Data, config: Data = {}) => {
  const name = String(reservation.nome ?? reservation.Nome ?? '').trim().split(/\s+/)[0].slice(0, 60) || 'visitante';
  const template = String(config.mensagemAgradecimentoVisita ?? TEMPLATE_AGRADECIMENTO_VISITA).trim().slice(0, 3500) || TEMPLATE_AGRADECIMENTO_VISITA;
  return template.replace(/\{nome\}/g, name).replace(/\{atividade\}/g, String(reservation.atividade ?? reservation.Atividade ?? 'sua experiência').slice(0, 200));
};

export const processarAgradecimentosPendentes = async (dependencies: Dependencies = {}) => {
  if (running) return;
  const db = dependencies.db ?? obterFirestoreAdmin();
  if (!db) return;
  const now = dependencies.now ?? (() => new Date());
  const send = dependencies.send ?? enviarMensagemTransacionalPeloAgente;
  running = true;
  try {
    const config = (await db.collection('configuracoes').doc('whatsapp').get()).data() ?? {};
    if (!dentroDoHorarioAgradecimento(now(), config)) return;
    const today = dateKey(now());
    const brDate = today.split('-').reverse().join('/');
    const snapshots = await Promise.all(['data', 'Data'].flatMap((field) => [today, brDate].map((date) => db.collection('reservas').where(field, '==', date).get())));
    const groups = new Map<string, Map<string, FirebaseFirestore.DocumentReference>>();
    for (const snapshot of snapshots) for (const document of snapshot.docs) {
      const data = document.data();
      if (!reservaElegivelAgradecimento(data, today)) continue;
      const destination = phone(data.telefone ?? data.Telefone);
      const group = groups.get(destination) ?? new Map();
      group.set(document.id, document.ref);
      groups.set(destination, group);
    }
    for (const [destination, records] of groups) {
      if (!dentroDoHorarioAgradecimento(now(), config) || dateKey(now()) !== today) break;
      const id = createHash('sha256').update(`${today}:${destination}`).digest('hex');
      const ref = db.collection('whatsapp_agradecimentos_visita').doc(id);
      const contactRefs = [destination, destination.length === 13 ? `${destination.slice(0, 4)}${destination.slice(5)}` : destination]
        .filter((value, index, values) => values.indexOf(value) === index).map((value) => db.collection('crm_whatsapp_contatos').doc(value));
      const acquired = await db.runTransaction(async (tx) => {
        const existing = (await tx.get(ref)).data() ?? {};
        if (['enviado', 'erro', 'opt_out'].includes(existing.status)) return null;
        if (existing.status === 'enviando' && millis(existing.bloqueadoAte) > now().getTime()) return null;
        if (millis(existing.proximaTentativaEm) > now().getTime()) return null;
        const contacts = await Promise.all(contactRefs.map((contact) => tx.get(contact)));
        const reservations = await Promise.all([...records.values()].map((record) => tx.get(record)));
        const eligible = reservations.filter((record) => record.exists && reservaElegivelAgradecimento(record.data()!, today));
        if (!eligible.length) return null;
        if (contacts.some((contact) => contact.data()?.optOutAt || contact.data()?.marketingOptIn === false)) {
          tx.set(ref, { dataVisita: today, telefone: destination, status: 'opt_out', atualizadoEm: FieldValue.serverTimestamp() }, { merge: true });
          return null;
        }
        const attempts = Number(existing.tentativas ?? 0) + 1;
        const message = existing.mensagem || montarAgradecimentoVisita(eligible[0].data()!, config);
        tx.set(ref, { dataVisita: today, telefone: destination, reservaIds: eligible.map((record) => record.id),
          status: 'enviando', mensagem: message, tentativas: attempts, bloqueadoAte: Timestamp.fromMillis(now().getTime() + 5 * 60_000), atualizadoEm: FieldValue.serverTimestamp() }, { merge: true });
        return { eligible, message, attempts };
      });
      if (!acquired) continue;
      const result: ResultadoEnvio = await send(destination, acquired.message, `agradecimento-visita:${today}:${destination}`,
        acquired.eligible[0].data()?.nome, { dataLimite: today, tipoDisparo: 'agradecimento_visita' })
        .catch(() => ({ enviado: false, motivo: 'falha_gateway' }));
      if (result.enviado) {
        const batch = db.batch();
        batch.set(ref, { status: 'enviado', enviadoEm: FieldValue.serverTimestamp(), messageId: result.messageId ?? null,
          bloqueadoAte: FieldValue.delete(), proximaTentativaEm: FieldValue.delete() }, { merge: true });
        for (const reservation of acquired.eligible) batch.set(reservation.ref, {
          whatsappAgradecimentoVisitaEnviado: true, whatsappAgradecimentoVisitaId: id,
          whatsappAgradecimentoVisitaEnviadoEm: FieldValue.serverTimestamp(),
        }, { merge: true });
        await batch.commit();
      } else {
        const paced = result.motivo === 'DISPATCH_PACED';
        await ref.set({ status: !paced && acquired.attempts >= 3 ? 'erro' : 'aguardando',
          tentativas: paced ? acquired.attempts - 1 : acquired.attempts, ultimoErro: result.motivo ?? 'falha_envio',
          bloqueadoAte: FieldValue.delete(), proximaTentativaEm: Timestamp.fromMillis(now().getTime() + Math.max(30_000, result.retryAfterMs ?? 5 * 60_000)), atualizadoEm: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      return;
    }
  } finally { running = false; }
};

export const iniciarProcessadorAgradecimentosPendentes = () => {
  if (timer) return;
  timer = setInterval(() => void processarAgradecimentosPendentes().catch((error) => console.error('[whatsapp][agradecimento-visita]', error)), 30_000);
  timer.unref?.();
  void processarAgradecimentosPendentes().catch((error) => console.error('[whatsapp][agradecimento-visita]', error));
};
