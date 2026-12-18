export async function consultarNotasDev(path: string, options: { body?: unknown; key?: string } = {}) {
  const key = process.env.NOTAS_DEV_API_KEY?.trim();
  const empresa = process.env.NOTAS_DEV_EMPRESA_ID?.trim();
  if (!key || !empresa) throw new Error("NOTAS_DEV_NOT_CONFIGURED");
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("INVALID_NOTAS_DEV_PATH");
  return fetch(`https://notas.dev/v1${path}`, {
    method: options.body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${key}`, "X-Empresa-Id": empresa,
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(options.key ? { "Idempotency-Key": options.key } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(15000), redirect: "error",
  });
}

export function seriesProducaoNotasDev(value: unknown) {
  if (!Array.isArray(value)) return [];
  return (value as Record<string, unknown>[]).flatMap(s => {
    if (!s || (s.modelo !== 'nfe' && s.modelo !== 'nfce') || s.ambiente !== 'producao'
      || typeof s.serie !== 'number' || !Number.isInteger(s.serie) || s.serie < 0 || s.serie > 889
      || !Number.isInteger(Number(s.proximo)) || Number(s.proximo) < 1) return [];
    return [{ modelo: s.modelo, serie: s.serie }];
  });
}
