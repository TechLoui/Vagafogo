import { NextFunction, Request, Response } from 'express';
import { AccessAuthError, autenticarIdentidadeFirebase, responderErroAcesso, usuarioPodeAdministrarCrm } from './crmAdminAuth';
import { obterFirestoreAdmin } from '../services/firebaseAdmin';

export const FISCAL_ACCESS_COLLECTION = '_fiscal_acessos';
export type FiscalRole = 'admin' | 'admin_fiscal' | 'contador';
export type FiscalIdentity = { uid: string; email?: string; role: FiscalRole };
export const perfilDaEquipeFiscal = (role: unknown) => role === 'admin_fiscal' ? 'admin_fiscal' : 'contador';

export const fiscalEmail = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';

export async function exigirAcessoFiscal(req: Request, res: Response, next: NextFunction) {
  try {
    const identity = await autenticarIdentidadeFirebase(req);
    const email = fiscalEmail(identity.email);
    if (usuarioPodeAdministrarCrm(identity.claims)) {
      res.locals.fiscalIdentity = { uid: identity.uid, email, role: 'admin' } satisfies FiscalIdentity;
      next();
      return;
    }
    const db = obterFirestoreAdmin();
    if (!db) throw new AccessAuthError(503, 'FISCAL_ACCESS_UNAVAILABLE', 'Acesso fiscal temporariamente indisponível.');
    const access = email ? (await db.collection(FISCAL_ACCESS_COLLECTION).doc(identity.uid).get()).data() : null;
    if (access?.active !== true || access.email !== email || (access.verifyEmail === true && !identity.emailVerified)) {
      throw new AccessAuthError(403, 'FISCAL_PERMISSION_REQUIRED', 'Esta conta ainda não tem acesso ao painel fiscal.');
    }
    res.locals.fiscalIdentity = { uid: identity.uid, email, role: perfilDaEquipeFiscal(access.role) } satisfies FiscalIdentity;
    next();
  } catch (error) { responderErroAcesso(res, error); }
}

export function obterIdentidadeFiscal(res: Response): FiscalIdentity {
  const identity = res.locals.fiscalIdentity as FiscalIdentity | undefined;
  if (!identity?.uid) throw new Error('Identidade fiscal ausente.');
  return identity;
}

export function exigirAdminFiscal(_req: Request, res: Response, next: NextFunction) {
  if (obterIdentidadeFiscal(res).role === 'contador') {
    responderErroAcesso(res, new AccessAuthError(403, 'FISCAL_ADMIN_REQUIRED', 'Apenas um administrador pode gerenciar os acessos fiscais.'));
    return;
  }
  next();
}
