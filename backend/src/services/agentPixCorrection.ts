import { createHash, randomUUID } from "crypto";
import { obterFirestoreAdmin } from "./firebaseAdmin";
import { leadPhoneVariants, simularReservaAgente, type CobrancaPixReservaCorrigida, type SnapshotPixReservaCorrigida } from "./agentReservationTools";
import { conferirCapacidadeNaTransacao, validadeCapacidadePix } from "./reservationCapacity";
import { FieldValue } from "firebase-admin/firestore";
import { reservaEstaConfirmada } from "./reservaStatus";

type Data = Record<string, any>;
export class AgentPixCorrectionError extends Error {
  constructor(public code: string, public statusCode = 409) { super(code); }
}
export type AgentPixCorrectionInput = Data & { reservaId?: unknown; telefone?: unknown; sessionId?: unknown; confirmouResumo?: unknown };
type Dependencies = { db?: FirebaseFirestore.Firestore; fetch?: typeof fetch; now?: () => number; simularReserva?: typeof simularReservaAgente };
export type AgentPixCorrectionResult = {
  status: "updated" | "reconciling" | "simulation"; reservaId: string; pagamentoId: string; operationId: string;
  valor: number; participantes: number; participantesPorTipo: Record<string, number>; idadesPorTipo: Record<string, number[]>;
  gruposParticipacao: unknown[]; horariosPorPacote: Record<string, string>; snapshot: SnapshotPixReservaCorrigida;
  cobranca: CobrancaPixReservaCorrigida & { billingType: "PIX"; status: string; value: number }; code?: string; simulacao?: boolean;
};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const object = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const stable = (value: any): any => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).filter(([, item]) => item !== undefined).map(([key, item]) => [key, stable(item)])) : value;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
const cents = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : -1;
const paid = (value: unknown) => ["RECEIVED", "CONFIRMED", "PAID", "RECEIVED_IN_CASH"].includes(String(value ?? "").toUpperCase());
const pending = (value: unknown) => ["PENDING", "OVERDUE"].includes(String(value ?? "").toUpperCase());
const active = (state: unknown) => ["processing", "reconciling", "awaiting_sync"].includes(String(state));
const material = (raw: Data) => ({ tipoOferta: raw.comboId ? "combo" : "pacote", ofertaId: raw.comboId || raw.pacoteIds?.[0],
  data: raw.data, horario: raw.horario, horariosPorPacote: raw.horariosPorPacote ?? {},
  participantesPorTipo: raw.participantesPorTipo ?? {}, idadesPorTipo: raw.idadesPorTipo ?? raw.gruposParticipacao?.[0]?.idadesPorTipo ?? {} });
const currentFingerprint = (raw: Data) => hash({ ...material(raw), valor: raw.valor, paymentId: raw.asaasPaymentId, grupos: raw.gruposParticipacao });
const safeSnapshot = (raw: Data): Data => Object.fromEntries([
  "tipoOferta", "ofertaId", "comboId", "pacoteIds", "atividade", "data", "horario", "horariosPorPacote", "participantes", "participantesPorTipo",
  "idadesPorTipo", "gruposParticipacao", "adultos", "criancas", "bariatrica", "naoPagante", "valor", "formaPagamento",
].filter((key) => raw[key] !== undefined).map((key) => [key, raw[key]]));

export async function corrigirPixReservaAgente(input: AgentPixCorrectionInput, dependencies: Dependencies = {}): Promise<AgentPixCorrectionResult> {
  const db = dependencies.db ?? obterFirestoreAdmin();
  if (!db) throw new AgentPixCorrectionError("AGENT_PIX_SERVICE_UNAVAILABLE", 503);
  const reservaId = text(input.reservaId), phone = text(input.telefone).replace(/\D/g, ""), session = text(input.sessionId);
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(reservaId) || phone.length < 10) throw new AgentPixCorrectionError("AGENT_PIX_IDENTITY_REQUIRED", 400);
  if (input.confirmouResumo !== true) throw new AgentPixCorrectionError("AGENT_PIX_SUMMARY_CONFIRMATION_REQUIRED", 400);
  const ref = db.collection("reservas").doc(reservaId), original = await ref.get();
  if (!original.exists) throw new AgentPixCorrectionError("AGENT_PIX_RESERVATION_NOT_FOUND", 404);
  const raw = original.data()!;
  const phones = leadPhoneVariants(raw.telefone);
  if (!leadPhoneVariants(phone).some((candidate) => phones.includes(candidate))) throw new AgentPixCorrectionError("AGENT_PIX_PHONE_MISMATCH", 403);
  if (session && (!/^whatsapp_\d{10,15}$/.test(session) || !leadPhoneVariants(session.slice(9)).some((candidate) => phones.includes(candidate)))) {
    throw new AgentPixCorrectionError("AGENT_PIX_SESSION_MISMATCH", 403);
  }
  const paymentId = text(raw.asaasPaymentId);
  if (!/^pay_[A-Za-z0-9_-]+$/.test(paymentId) || (input.pagamentoId && input.pagamentoId !== paymentId)) throw new AgentPixCorrectionError("AGENT_PIX_PAYMENT_MISMATCH", 409);
  if (String(raw.formaPagamento ?? "").toUpperCase() !== "PIX") throw new AgentPixCorrectionError("AGENT_PIX_METHOD_UNSUPPORTED", 409);
  const groups = Array.isArray(raw.gruposParticipacao) ? raw.gruposParticipacao : [];
  if (groups.length > 1) throw new AgentPixCorrectionError("AGENT_PIX_MULTI_GROUP_UNSUPPORTED", 409);
  const canonicalField = (key: string, value: unknown) => key === "nome" ? text(value)
    : key === "email" ? text(value).toLowerCase() : key === "cpf" ? String(value ?? "").replace(/\D/g, "")
    : ["temPet", "confirmouCarteirinhaBariatrica", "whatsappMarketingOptIn"].includes(key) ? value === true : value ?? [];
  for (const key of ["nome", "email", "cpf", "temPet", "confirmouCarteirinhaBariatrica", "whatsappMarketingOptIn", "perguntasPersonalizadas"]) {
    if (input[key] !== undefined && hash(canonicalField(key, input[key])) !== hash(canonicalField(key, raw[key]))) throw new AgentPixCorrectionError("AGENT_PIX_FIELDS_UNSUPPORTED", 400);
  }
  const before = material(raw);
  for (const key of ["tipoOferta", "ofertaId", "data", "horario", "horariosPorPacote"] as const) {
    if (input[key] !== undefined && hash(input[key]) !== hash(before[key])) throw new AgentPixCorrectionError("AGENT_PIX_SCHEDULE_CHANGE_UNSUPPORTED", 409);
  }
  const requested = { ...before, participantesPorTipo: input.participantesPorTipo ?? before.participantesPorTipo,
    idadesPorTipo: input.idadesPorTipo ?? before.idadesPorTipo };
  const requestHash = hash(requested), operationId = hash({ reservaId, paymentId, requestHash });
  const opRef = db.collection("_agent_pix_corrections").doc(operationId), storedOperation = await opRef.get();
  const oldOperation = storedOperation.data();
  if (reservaEstaConfirmada(raw) && (!oldOperation || oldOperation.state === "completed" || !(oldOperation.providerUpdated || oldOperation.providerUpdateStarted))) throw new AgentPixCorrectionError("AGENT_PIX_ALREADY_PAID", 409);
  if (/cancel|estorn|refund|chargeback/i.test(String(raw.status ?? ""))) throw new AgentPixCorrectionError("AGENT_PIX_RESERVATION_CLOSED", 409);
  const now = dependencies.now ?? Date.now, instant = now();
  let snapshot: Data;
  if (oldOperation?.snapshot) snapshot = oldOperation.snapshot;
  else {
    const quote = await (dependencies.simularReserva ?? simularReservaAgente)({ ...requested,
      reservaId, telefone: phone,
      temPet: raw.temPet, confirmouCarteirinhaBariatrica: raw.confirmouCarteirinhaBariatrica, perguntasPersonalizadas: raw.perguntasPersonalizadas });
    if (!quote.disponivel) throw new AgentPixCorrectionError("AGENT_PIX_AVAILABILITY_CHANGED", 409);
    if (!quote.prontoParaPagamento || cents(quote.valor) < 0) throw new AgentPixCorrectionError("AGENT_PIX_DATA_INCOMPLETE", 400);
    const legacy = quote.categoriasLegadas;
    snapshot = { tipoOferta: quote.oferta.tipo, ofertaId: quote.oferta.id, comboId: quote.oferta.tipo === "combo" ? quote.oferta.id : null,
      pacoteIds: quote.oferta.pacoteIds, atividade: quote.oferta.nome, data: quote.data, horario: raw.horario,
      horariosPorPacote: quote.horariosPorPacote, participantes: quote.participantes, participantesPorTipo: quote.participantesPorTipo,
      idadesPorTipo: quote.idadesPorTipo, adultos: legacy.adultos, criancas: legacy.criancas, bariatrica: legacy.bariatrica,
      naoPagante: legacy.naoPagantes, valor: quote.valor, formaPagamento: "PIX",
      gruposParticipacao: [{ tipo: quote.oferta.tipo, refId: quote.oferta.id, nome: quote.oferta.nome, pacoteIds: quote.oferta.pacoteIds,
        participantesPorTipo: quote.participantesPorTipo, idadesPorTipo: quote.idadesPorTipo, participantes: quote.participantes }] };
  }
  const response = (state: AgentPixCorrectionResult["status"], charge: Partial<AgentPixCorrectionResult["cobranca"]> = {}, extra: Data = {}): AgentPixCorrectionResult => ({ status: state, reservaId, pagamentoId: paymentId, operationId,
    valor: snapshot.valor, participantes: snapshot.participantes, participantesPorTipo: snapshot.participantesPorTipo,
    idadesPorTipo: snapshot.idadesPorTipo, gruposParticipacao: snapshot.gruposParticipacao, horariosPorPacote: snapshot.horariosPorPacote,
    snapshot: { ...safeSnapshot(snapshot), valor: snapshot.valor, participantes: snapshot.participantes,
      participantesPorTipo: snapshot.participantesPorTipo, idadesPorTipo: snapshot.idadesPorTipo,
      horariosPorPacote: snapshot.horariosPorPacote, horario: snapshot.horario, data: snapshot.data,
      oferta: { tipo: snapshot.tipoOferta, id: snapshot.ofertaId, nome: snapshot.atividade, pacoteIds: snapshot.pacoteIds }, confirmouResumo: true },
    cobranca: { id: paymentId, billingType: "PIX", status: "PENDING", value: snapshot.valor, ...charge }, ...extra });
  if (input.mode === "test" || input.teste === true) return response("simulation", { status: "PENDING" }, { simulacao: true });
  const owner = randomUUID();
  const acquired = await db.runTransaction(async (tx) => {
    const [current, operation] = await Promise.all([tx.get(ref), tx.get(opRef)]);
    if (!current.exists || current.data()?.asaasPaymentId !== paymentId) throw new AgentPixCorrectionError("AGENT_PIX_PAYMENT_MISMATCH", 409);
    const currentData = current.data()!, previous = operation.data();
    if (previous && currentData.pixCorrectionOperationId && currentData.pixCorrectionOperationId !== operationId) throw new AgentPixCorrectionError("AGENT_PIX_OPERATION_SUPERSEDED", 409);
    if (currentData.pixCorrectionOperationId && currentData.pixCorrectionOperationId !== operationId && active(currentData.pixCorrectionState)) throw new AgentPixCorrectionError("AGENT_PIX_CORRECTION_IN_PROGRESS", 409);
    if (previous?.leaseExpiresAt > instant) return false;
    if (!previous && reservaEstaConfirmada(currentData)) throw new AgentPixCorrectionError("AGENT_PIX_ALREADY_PAID", 409);
    if (/cancel|estorn|refund|chargeback/i.test(String(currentData.status ?? ""))) throw new AgentPixCorrectionError("AGENT_PIX_RESERVATION_CLOSED", 409);
    if (!previous && currentFingerprint(currentData) !== currentFingerprint(raw)) throw new AgentPixCorrectionError("AGENT_PIX_RESERVATION_CHANGED", 409);
    const dayRef = await conferirCapacidadeNaTransacao(db, tx, reservaId, { ...currentData, ...snapshot }, { now: new Date(instant) });
    const held = currentData.capacidadeReservadaAte;
    const heldMillis = held?.toMillis?.() ?? held?.getTime?.() ?? Date.parse(String(held ?? ""));
    const holdUntil = Number.isFinite(heldMillis) && heldMillis > instant ? held : validadeCapacidadePix(undefined, snapshot.data, new Date(instant));
    tx.set(dayRef, { checkoutCapacityRevision: FieldValue.increment(1) }, { merge: true });
    tx.set(opRef, { reservaId, paymentId, requestHash, snapshot, oldValue: previous?.oldValue ?? raw.valor,
      originalFingerprint: previous?.originalFingerprint ?? currentFingerprint(raw), providerUpdated: previous?.providerUpdated ?? false,
      state: previous?.state ?? "processing", owner, leaseExpiresAt: instant + 300000, updatedAt: new Date(instant),
      ...(previous ? {} : { createdAt: new Date(instant) }) }, { merge: true });
    tx.update(ref, { pixCorrectionOperationId: operationId, pixCorrectionState: "processing", pixCorrecaoPendente: true,
      capacidadeParticipantesEmCorrecao: Math.max(Number(currentData.participantes) || 0, Number(snapshot.participantes) || 0),
      capacidadeReservadaAte: holdUntil });
    return true;
  });
  if (!acquired) return response("reconciling", {}, { code: "AGENT_PIX_CORRECTION_IN_PROGRESS" });
  const operation = (await opRef.get()).data()!;
  const requestProvider = async (method: string, path: string, body?: Data) => {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15000);
    try {
      const result = await (dependencies.fetch ?? fetch)(`https://api.asaas.com/v3/payments/${encodeURIComponent(paymentId)}${path}`, {
        method, headers: { accept: "application/json", access_token: process.env.ASAAS_API_KEY ?? "", ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: controller.signal });
      const data = await result.json().catch(() => ({})) as Data;
      if (!result.ok) throw new AgentPixCorrectionError("AGENT_PIX_PROVIDER_UNAVAILABLE", 503);
      return data;
    } finally { clearTimeout(timer); }
  };
  const validatePayment = (payment: Data) => {
    if (payment.id !== paymentId || payment.externalReference !== reservaId || payment.billingType !== "PIX" || payment.deleted === true) throw new AgentPixCorrectionError("AGENT_PIX_PAYMENT_MISMATCH", 409);
  };
  try {
    let payment = await requestProvider("GET", ""); validatePayment(payment);
    const alreadyUpdated = operation.providerUpdated === true || operation.providerUpdateStarted === true;
    if (paid(payment.status) && (!alreadyUpdated || cents(payment.value) !== cents(snapshot.valor))) throw new AgentPixCorrectionError("AGENT_PIX_ALREADY_PAID", 409);
    if (!pending(payment.status) && !paid(payment.status)) throw new AgentPixCorrectionError("AGENT_PIX_PAYMENT_STATE_UNSUPPORTED", 409);
    const atTarget = cents(payment.value) === cents(snapshot.valor);
    if (!alreadyUpdated && cents(payment.value) !== cents(operation.oldValue)) throw new AgentPixCorrectionError("AGENT_PIX_VALUE_MISMATCH", 409);
    if (!atTarget && cents(payment.value) !== cents(operation.oldValue)) throw new AgentPixCorrectionError("AGENT_PIX_VALUE_MISMATCH", 409);
    if (!alreadyUpdated || !atTarget) {
      if (paid(payment.status)) throw new AgentPixCorrectionError("AGENT_PIX_ALREADY_PAID", 409);
      await opRef.update({ providerUpdateStarted: true, updatedAt: new Date(now()) });
      await requestProvider("PUT", "", { billingType: "PIX", value: snapshot.valor, dueDate: payment.dueDate });
      await opRef.update({ providerUpdated: true, updatedAt: new Date(now()) });
      payment = await requestProvider("GET", ""); validatePayment(payment);
    }
    if (cents(payment.value) !== cents(snapshot.valor) || (!pending(payment.status) && !paid(payment.status))) throw new AgentPixCorrectionError("AGENT_PIX_PROVIDER_RECONCILIATION_REQUIRED", 503);
    await db.runTransaction(async (tx) => {
      const [current, op] = await Promise.all([tx.get(ref), tx.get(opRef)]);
      const data = current.data()!, saved = op.data()!;
      if (!current.exists || data.asaasPaymentId !== paymentId || data.pixCorrectionOperationId !== operationId || saved.owner !== owner) throw new AgentPixCorrectionError("AGENT_PIX_RESERVATION_CHANGED", 409);
      if (/cancel|estorn|refund|chargeback/i.test(String(data.status ?? ""))) throw new AgentPixCorrectionError("AGENT_PIX_RESERVATION_CLOSED", 409);
      if (reservaEstaConfirmada(data) && !paid(payment.status)) throw new AgentPixCorrectionError("AGENT_PIX_PAYMENT_RACE", 409);
      if (currentFingerprint(data) !== saved.originalFingerprint && currentFingerprint(data) !== currentFingerprint({ ...data, ...snapshot })) throw new AgentPixCorrectionError("AGENT_PIX_RESERVATION_CHANGED", 409);
      tx.update(ref, { ...safeSnapshot(snapshot), pixCorrectionState: "awaiting_sync", pixCorrecaoPendente: true,
        pixCorrectionUpdatedAt: new Date(now()) });
      tx.update(opRef, { state: "awaiting_sync", providerUpdated: true, leaseExpiresAt: 0, updatedAt: new Date(now()) });
    });
    const pix = await requestProvider("GET", "/pixQrCode");
    if (!text(pix.payload) || !text(pix.encodedImage)) throw new AgentPixCorrectionError("AGENT_PIX_QR_UNAVAILABLE", 503);
    await ref.update({ capacidadeReservadaAte: validadeCapacidadePix(pix.expirationDate, snapshot.data, new Date(now())) });
    return response("updated", { status: payment.status, pixKey: pix.payload, qrCodeImage: `data:image/png;base64,${pix.encodedImage}`,
      expirationDate: pix.expirationDate ?? null });
  } catch (error) {
    const unsafePaid = error instanceof AgentPixCorrectionError && error.code === "AGENT_PIX_ALREADY_PAID";
    const started = (await opRef.get()).data()?.providerUpdateStarted === true;
    await db.runTransaction(async (tx) => {
      const [current, saved] = await Promise.all([tx.get(ref), tx.get(opRef)]);
      if (saved.data()?.owner !== owner) return;
      tx.update(opRef, { state: unsafePaid || !started ? "blocked" : "reconciling", leaseExpiresAt: 0,
        lastError: error instanceof AgentPixCorrectionError ? error.code : "AGENT_PIX_PROVIDER_UNAVAILABLE", updatedAt: new Date(now()) });
      if (current.exists && current.data()?.pixCorrectionOperationId === operationId) tx.update(ref, {
        pixCorrectionState: unsafePaid || !started ? "blocked" : "reconciling", pixCorrecaoPendente: started && !unsafePaid });
    });
    if (unsafePaid || !started) throw error instanceof AgentPixCorrectionError ? error : new AgentPixCorrectionError("AGENT_PIX_PROVIDER_UNAVAILABLE", 503);
    return response("reconciling", {}, { code: "AGENT_PIX_RECONCILIATION_REQUIRED" });
  }
}

/** Call only after the current QR, draft and handoff caches have all been synchronized. */
export async function concluirSincronizacaoPixCorrigido(reservaId: string, operationId: string, dependencies: Pick<Dependencies, "db" | "now"> = {}) {
  const db = dependencies.db ?? obterFirestoreAdmin();
  if (!db) throw new AgentPixCorrectionError("AGENT_PIX_SERVICE_UNAVAILABLE", 503);
  const ref = db.collection("reservas").doc(reservaId), opRef = db.collection("_agent_pix_corrections").doc(operationId);
  await db.runTransaction(async (tx) => {
    const [reservation, operation] = await Promise.all([tx.get(ref), tx.get(opRef)]);
    const raw = reservation.data(), op = operation.data();
    if (!raw || !op || raw.pixCorrectionOperationId !== operationId || op.state !== "awaiting_sync" || op.providerUpdated !== true
      || raw.asaasPaymentId !== op.paymentId || currentFingerprint(raw) !== currentFingerprint({ ...raw, ...op.snapshot })) throw new AgentPixCorrectionError("AGENT_PIX_OPERATION_MISMATCH", 409);
    tx.update(ref, { pixCorrectionState: "completed", pixCorrecaoPendente: false });
    tx.update(opRef, { state: "completed", leaseExpiresAt: 0, updatedAt: new Date((dependencies.now ?? Date.now)()) });
  });
}
