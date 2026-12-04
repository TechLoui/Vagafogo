import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import logo from "../assets/logo.jpg";
import { BookingSection } from "../components/BookingSection";
import { carregarCheckoutAgente, type AgentCheckoutHandoff } from "../features/agentCheckout";
import { parseBookingPrefill } from "../utils/bookingPrefill";
import type { AffiliateReferral } from "../features/affiliateReferral";
import { AgencyLogo } from "../features/affiliates/AgencyLogo";
import { brandThemeStyle } from "../features/affiliates/affiliateBranding";
import { useReferralBooking } from "../features/useReferralBooking";

export function Reserva({ agencyReferral }: { agencyReferral?: AffiliateReferral } = {}) {
  const [searchParams] = useSearchParams();
  const isReferralBooking = useReferralBooking();
  const hideContact = isReferralBooking || Boolean(agencyReferral);
  const initialPrefill = useMemo(() => parseBookingPrefill(searchParams), [searchParams]);
  const isCheckoutModal = searchParams.get("checkout_modal") === "1";
  const experienceParam = searchParams.get("experiencia");
  const initialExperience =
    experienceParam === "brunch" || experienceParam === "trilha"
      ? experienceParam
      : undefined;
  const initialPackageId = searchParams.get("pacote")?.trim() || undefined;
  const initialComboId = searchParams.get("combo")?.trim() || undefined;
  const initialDate = /^\d{4}-\d{2}-\d{2}$/.test(searchParams.get("data") ?? "")
    ? searchParams.get("data")!
    : undefined;
  const initialTime = /^\d{1,2}:\d{2}$/.test(searchParams.get("horario") ?? "")
    ? searchParams.get("horario")!
    : undefined;
  const agentCheckoutToken = searchParams.get("agent_checkout")?.trim() || undefined;
  const [agentCheckout, setAgentCheckout] = useState<AgentCheckoutHandoff>();
  const [loadingAgentCheckout, setLoadingAgentCheckout] = useState(Boolean(agentCheckoutToken));
  const [agentCheckoutError, setAgentCheckoutError] = useState("");

  useEffect(() => {
    if (!agentCheckoutToken) {
      setAgentCheckout(undefined);
      setAgentCheckoutError("");
      setLoadingAgentCheckout(false);
      return;
    }
    const controller = new AbortController();
    setLoadingAgentCheckout(true);
    setAgentCheckoutError("");
    carregarCheckoutAgente(agentCheckoutToken, controller.signal)
      .then(setAgentCheckout)
      .catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setAgentCheckout(undefined);
        setAgentCheckoutError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingAgentCheckout(false);
      });
    return () => controller.abort();
  }, [agentCheckoutToken]);

  return (
    <div
      className={`reserva-page relative flex h-[100svh] min-h-[520px] flex-col overflow-clip bg-[#F7FAEF]${agencyReferral ? ' reserva-page--agency' : ''}`}
      style={{ background: "linear-gradient(145deg, #F7FAEF 0%, #f3efe7 52%, #eef5e7 100%)", ...(agencyReferral ? brandThemeStyle(agencyReferral.agencyBranding) : {}) }}
    >
      <div className="pointer-events-none absolute -left-24 top-24 h-72 w-72 rounded-full bg-[#E0B13C]/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 bottom-10 h-80 w-80 rounded-full bg-[#8B4F23]/10 blur-3xl" />

      <header className="reserva-header relative z-20 shrink-0 border-b border-[#8B4F23]/10 bg-white/75 px-3 py-2.5 shadow-sm backdrop-blur-xl sm:px-5 sm:py-3">
        <div className="mx-auto flex max-w-screen-xl items-center justify-between gap-3">
          <Link
            to="/"
            aria-label="Voltar para a página inicial"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-[#8B4F23]/15 bg-white px-3 text-sm font-semibold text-[#8B4F23] shadow-sm transition hover:border-[#8B4F23]/30 hover:bg-[#8B4F23]/5 sm:min-w-[88px]"
          >
            <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            <span className="hidden sm:inline">Voltar</span>
          </Link>

          {agencyReferral ? <div className="reserva-agency-brand"><img src={logo} alt="Vagafogo" width={46} height={46} /><i aria-hidden="true" /><AgencyLogo url={agencyReferral.agencyLogoUrl} name={agencyReferral.agencyName || 'Agência'} /><div className="reserva-agency-brand-text"><p>Reserva online · Vagafogo</p><h1 title={agencyReferral.agencyName || undefined}>{agencyReferral.agencyName}</h1></div></div> : <div className="flex min-w-0 items-center justify-center gap-2.5 text-center sm:gap-3">
            <img
              src={logo}
              alt="Vagafogo"
              className="reserva-logo h-10 w-10 shrink-0 rounded-full border-2 border-[#8B4F23]/15 object-cover shadow-sm sm:h-12 sm:w-12"
              loading="eager"
            />
            <div className="min-w-0 text-left">
              <p className="text-[9px] font-bold uppercase tracking-[0.1em] text-[#8B4F23]/65 min-[360px]:text-[10px] min-[360px]:tracking-[0.2em]">Reserva online</p>
              <h1 className="truncate font-display text-sm font-bold leading-tight text-[#2D1E0F] sm:text-xl">
                <span className="min-[360px]:hidden">Vagafogo</span>
                <span className="hidden min-[360px]:inline sm:hidden">Experiência Vagafogo</span>
                <span className="hidden sm:inline">Sua experiência na Vagafogo</span>
              </h1>
            </div>
          </div>}

          {isCheckoutModal || hideContact ? (
            <div className="h-10 w-[78px] shrink-0 sm:w-[110px]" aria-hidden="true" />
          ) : (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event("vagafogo:open-chat"))}
              aria-label="Abrir Fale Conosco com a Jatobá"
              className="reserva-contact inline-flex h-10 w-[78px] shrink-0 items-center justify-center gap-1 rounded-full bg-[#214f3e] px-1.5 text-[10px] font-semibold leading-[1.05] text-white shadow-sm transition hover:bg-[#17634b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#214f3e] sm:w-[110px] sm:gap-1.5 sm:px-2 sm:text-xs"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5 8 8 0 0 1-3-.6L4 20l1.6-5.1A7.5 7.5 0 1 1 20 11.5Z" />
                <path d="M8.5 11.5h8" />
              </svg>
              <span className="sm:hidden">Fale<br />Conosco</span>
              <span className="hidden sm:inline">Fale Conosco</span>
            </button>
          )}
        </div>
      </header>

      <main id="conteudo-principal" tabIndex={-1} className="relative min-h-0 flex-1">
        {loadingAgentCheckout ? (
          <div className="flex h-full items-center justify-center px-4 text-center">
            <div className="rounded-2xl border border-[#8B4F23]/15 bg-white px-6 py-5 shadow-sm">
              <div className="mx-auto mb-3 h-7 w-7 animate-spin rounded-full border-2 border-[#8B4F23]/20 border-t-[#8B4F23]" />
              <p className="font-semibold text-[#2D1E0F]">Preparando a etapa final da reserva...</p>
            </div>
          </div>
        ) : (
          <>
            {agentCheckoutError ? (
              <div className="absolute left-1/2 top-3 z-30 w-[min(92%,680px)] -translate-x-1/2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-sm text-amber-900 shadow-lg">
                Este link não conseguiu recuperar os dados completos do atendimento. Confira os dados antes de continuar.
              </div>
            ) : null}
            <BookingSection
              initialExperience={initialExperience}
              initialPackageId={initialPackageId}
              initialComboId={initialComboId}
              initialDate={initialDate}
              initialTime={initialTime}
              initialParticipantsByType={initialPrefill.participants}
              initialAgesByType={initialPrefill.ages}
              initialTimesByPackage={initialPrefill.times}
              initialAgentCheckout={agentCheckout}
            />
          </>
        )}
      </main>

      <footer className="reserva-footer relative z-10 hidden shrink-0 border-t border-[#8B4F23]/10 bg-white/50 px-4 py-1.5 text-center xl:block">
        <p className="text-xs text-gray-400">
          © {new Date().getFullYear()} Santuário Vagafogo · Pirenópolis, GO
          {!hideContact && <> ·{" "}<a href="/?atendimento=1" className="text-[#8B4F23] hover:underline">
            (62) 99222-5471
          </a></>}
        </p>
      </footer>
    </div>
  );
}
