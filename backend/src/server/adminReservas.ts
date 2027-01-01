import { Router } from "express";
import { exigirAdminCrm, obterIdentidadeAdminCrm } from "../middleware/crmAdminAuth";
import { salvarReservaAdmin } from "../services/adminReservationWrite";
import { ReservationCapacityError } from "../services/reservationCapacity";

export const adminReservasRouter = Router();
adminReservasRouter.use(exigirAdminCrm);
for (const agendaOnly of [false, true]) {
  const route = agendaOnly ? "/:id/agenda" : "/:id";
  const handler = async (req: any, res: any) => {
    try {
      const body = req.body || {};
      const result = await salvarReservaAdmin(String(req.params.id || ""), body.reserva || body,
        obterIdentidadeAdminCrm(res).uid, { criar: !agendaOnly && body.criar === true,
          somenteAgenda: agendaOnly, expectedRevision: typeof body.expectedRevision === "number" ? body.expectedRevision : undefined });
      res.json({ success: true, ...result });
    } catch (error) {
      const known = error instanceof ReservationCapacityError;
      res.status(known ? error.status : 503).json({ success: false,
        code: known ? error.code : "BOOKING_SAVE_UNAVAILABLE",
        error: known ? error.message : "Não foi possível salvar a reserva. Tente novamente em instantes." });
    }
  };
  if (agendaOnly) adminReservasRouter.patch(route, handler);
  else adminReservasRouter.put(route, handler);
}
