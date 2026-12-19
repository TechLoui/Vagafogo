import { auth } from '../../../firebase';

const API = import.meta.env.VITE_API_BASE ?? 'https://vagafogo-production.up.railway.app';

export type FiscalRole = 'admin' | 'admin_fiscal' | 'contador';

export class FiscalApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function requestFiscal(path: string, init?: RequestInit) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new FiscalApiError(401, 'Entre novamente para acessar o painel fiscal.');
  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API}/crm/fiscal/${path}`, { ...init, headers, cache: 'no-store' });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new FiscalApiError(response.status, data.error || 'Não foi possível concluir a consulta fiscal.');
  }
  return response;
}
