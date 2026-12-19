import { createBrowserRouter, redirect } from "react-router-dom";
import { AppLayout, PageLoader } from "./components/AppLayout";
import { Seo } from "./components/Seo";
import { FISCAL_LOGIN_PATH, FISCAL_PORTAL_PATH } from "./features/fiscal/fiscalNavigation";

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    hydrateFallbackElement: <PageLoader />,
    children: [
      {
        path: "/",
        lazy: async () => {
          const { Home } = await import("./pages/home");
          return { Component: Home };
        },
      },
      {
        path: "/brunch",
        lazy: async () => {
          const { Brunch } = await import("./pages/Brunch");
          return { Component: Brunch };
        },
      },
      {
        path: "/trilha",
        lazy: async () => {
          const { Trilha } = await import("./pages/Trilha");
          return { Component: Trilha };
        },
      },
      {
        path: "/historia",
        lazy: async () => {
          const { Historia } = await import("./pages/Historia");
          return { Component: Historia };
        },
      },
      {
        path: "/historia/pirenopolis",
        lazy: async () => {
          const { HistoriaPirenopolis } = await import("./pages/HistoriaPirenopolis");
          return { Component: HistoriaPirenopolis };
        },
      },
      {
        path: "/planeje-sua-visita",
        lazy: async () => {
          const { PlanejeVisita } = await import("./pages/PlanejeVisita");
          return { Component: PlanejeVisita };
        },
      },
      {
        path: "/educacao-ambiental",
        lazy: async () => {
          const { EducacaoAmbiental } = await import("./pages/EducacaoAmbiental");
          return { Component: EducacaoAmbiental };
        },
      },
      {
        path: "/reservar",
        lazy: async () => {
          const { Reserva } = await import("./pages/Reserva");
          return { Component: Reserva };
        },
      },
      {
        path: "/minha-reserva",
        lazy: async () => {
          const { MinhaReserva } = await import("./pages/MinhaReserva");
          return { Component: MinhaReserva };
        },
      },
      {
        path: "/formulario/:publicId",
        lazy: async () => {
          const { FormularioPublico } = await import("./pages/FormularioPublico");
          return { Component: FormularioPublico };
        },
      },
      {
        path: "/afiliados/login",
        lazy: async () => {
          const { AffiliateLogin } = await import("./pages/AffiliateLogin");
          return { Component: AffiliateLogin };
        },
      },
      {
        path: "/afiliados/ativar/:token",
        lazy: async () => {
          const { AffiliateActivation } = await import("./pages/AffiliateActivation");
          return { Component: AffiliateActivation };
        },
      },
      ...(["agency", "partner"] as const).map((role) => ({
        path: role === "agency" ? "/agencia" : "/parceiro",
        lazy: async () => {
          const [{ AffiliatePortal }, { ProtectedRoute }] = await Promise.all([
            import("./pages/AffiliatePortal"),
            import("./components/ProtectedRoute"),
          ]);
          function ProtectedAffiliatePortal() {
            return (
              <ProtectedRoute redirectTo="/afiliados/login" allowedRoles={[role]} onRoleMismatch="switch-account">
                <AffiliatePortal />
              </ProtectedRoute>
            );
          }
          return { Component: ProtectedAffiliatePortal };
        },
      })),
      {
        path: "/login",
        lazy: async () => {
          const { LoginAdmin } = await import("./pages/LoginAdmin");
          return { Component: LoginAdmin };
        },
      },
      {
        path: "/admin",
        loader: ({ request }) => new URL(request.url).searchParams.get('aba') === 'fiscal' ? redirect(FISCAL_PORTAL_PATH) : null,
        lazy: async () => {
          const [{ Admin }, { ProtectedRoute }] = await Promise.all([
            import("./pages/Admin"),
            import("./components/ProtectedRoute"),
          ]);

          function ProtectedAdmin() {
            return (
              <ProtectedRoute>
                <Admin />
              </ProtectedRoute>
            );
          }

          return { Component: ProtectedAdmin };
        },
      },
      {
        path: "/CRM/login",
        lazy: async () => {
          const { CRMLogin } = await import("./pages/CRMLogin");
          return { Component: CRMLogin };
        },
      },
      {
        path: "/CRM",
        lazy: async () => {
          const [{ CRM }, { ProtectedRoute }] = await Promise.all([
            import("./pages/CRM"),
            import("./components/ProtectedRoute"),
          ]);

          function ProtectedCRM() {
            return (
              <ProtectedRoute redirectTo="/CRM/login">
                <CRM />
              </ProtectedRoute>
            );
          }

          return { Component: ProtectedCRM };
        },
      },
      {
        path: "/agente",
        lazy: async () => {
          const [{ Agente }, { ProtectedRoute }] = await Promise.all([
            import("./pages/Agente"),
            import("./components/ProtectedRoute"),
          ]);

          function ProtectedAgent() {
            return (
              <ProtectedRoute redirectTo="/CRM/login">
                <Agente />
              </ProtectedRoute>
            );
          }

          return { Component: ProtectedAgent };
        },
      },
      {
        path: "/:agencySlug",
        lazy: async () => {
          const { AgencyReferral } = await import("./pages/AgencyReferral");
          return { Component: AgencyReferral };
        },
      },
      {
        path: "*",
        lazy: async () => {
          const { NotFound } = await import("./pages/NotFound");
          return { Component: NotFound };
        },
      },
    ],
  },
  {
    path: FISCAL_PORTAL_PATH,
    hydrateFallbackElement: <PageLoader />,
    lazy: async () => {
      const { FiscalAccess } = await import('./features/fiscal/FiscalAccess');
      function ProtectedFiscalPortal() {
        return <>
          <Seo path={FISCAL_PORTAL_PATH} title="Notas fiscais | Vagafogo" description="Painel restrito de notas fiscais da Vagafogo." noindex />
          <FiscalAccess />
        </>;
      }
      return { Component: ProtectedFiscalPortal };
    },
  },
  {
    path: FISCAL_LOGIN_PATH,
    hydrateFallbackElement: <PageLoader />,
    lazy: async () => {
      const { LoginAdmin } = await import('./pages/LoginAdmin');
      function FiscalLogin() {
        return <>
          <Seo path={FISCAL_LOGIN_PATH} title="Acesso fiscal | Vagafogo" description="Acesso restrito ao painel de notas fiscais da Vagafogo." noindex />
          <LoginAdmin fiscal />
        </>;
      }
      return { Component: FiscalLogin };
    },
  },
]);
