export function removerCodigoConfirmacao(texto: string, reservaId?: string) {
  const referencias = ["\\{\\{?\\s*(?:codigoReserva|reservaId|idReserva)\\s*\\}\\}?"];
  if (reservaId?.trim()) referencias.push(reservaId.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const referencia = `(?:${referencias.join("|")})`;
  return texto
    .replace(/^[\t ]*[^\r\n]*(?:(?:consult[ae]|acompanhe)[^\r\n]*c[oó]digo|(?:envie|informe|digite)[^\r\n]*c[oó]digo[^\r\n]*(?:reserva|confirma[cç][aã]o))[^\r\n]*$/gmi,
      "Consulte sua reserva pelo CPF do titular em https://vagafogo.com.br/minha-reserva.")
    .replace(/(\/minha-reserva\/?)\?codigo=[^\s<>"']*/gi, "$1")
    .replace(new RegExp(`^[\\t ]*(?:[*•-]\\s*)?(?:c[oó]digo(?:\\s+da\\s+reserva)?|localizador)\\s*[:#-]?\\s*${referencia}[\\t ]*[.!]?[\\t ]*(?:\\r?\\n|$)`, "gmi"), "")
    .replace(new RegExp(referencia, "gi"), "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
