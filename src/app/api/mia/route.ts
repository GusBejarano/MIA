import { NextRequest, NextResponse } from "next/server";
import {
  OnboardingSession,
  type Profile,
  type Stage,
} from "@/lib/mia/onboarding";
import type { ChatMessage } from "@/lib/mia/claudeClient";
import type { UiMessage, NavLink } from "@/lib/mia/uiMessages";
import { timed } from "@/lib/mia/timing";
import { checkAndConsumeMiaQuery, logConsultaMia, logLimiteMiaAlcanzado } from "@/lib/mia/store";
import { logAiFailure, AI_FAILURE_USER_MESSAGE } from "@/lib/mia/aiFailures";

// Hora local (Bogota) en formato "3:45 p.m." - solo para el mensaje de
// limite de consultas (S1-A3), no hay otro lugar en la app que muestre
// una hora del dia (formatDateEs en discovery.ts solo formatea fechas).
function formatHourBogota(iso: string): string {
  return new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

// Backend stateless (Netlify Functions no conservan memoria entre
// invocaciones): el estado completo de la sesion viaja de ida y vuelta
// con el cliente en cada turno, en vez de vivir en el servidor.
type ClientState = {
  history: ChatMessage[];
  stage: Stage;
  profile: Profile;
  userId?: string;
};

type RequestBody = {
  phone: string;
  message?: string;
  state?: ClientState;
  locationPermissionGranted?: boolean;
  detectedCity?: string;
  lat?: number;
  lng?: number;
  chipSelection?: string[];
  viewDetailId?: string;
  /** false = esta visita ya registro session_started (mismo tab, solo un refresco) - ver MiaChat.tsx. Ausente/true = registrarlo. */
  logVisit?: boolean;
  /** Chat abierto desde el tab "Sugerencias" vacío (dev 2.5) - ver OnboardingSession.handleUserMessage. */
  suggestionsOnly?: boolean;
};

export async function POST(req: NextRequest) {
  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalido" }, { status: 400 });
  }

  const {
    phone,
    message,
    state,
    locationPermissionGranted,
    detectedCity,
    lat,
    lng,
    chipSelection,
    viewDetailId,
    logVisit,
    suggestionsOnly,
  } = body;

  if (!phone || typeof phone !== "string") {
    return NextResponse.json(
      { error: "Falta el numero de telefono" },
      { status: 400 }
    );
  }

  const session = new OnboardingSession(phone);

  try {
    let reply: string;
    let ui: UiMessage[] = [];
    let navLinks: NavLink[] | undefined;

    if (!state) {
      const turn = await timed("route:session.start(total)", () =>
        session.start({ locationPermissionGranted, detectedCity, lat, lng, logVisit })
      );
      reply = turn.reply;
      ui = turn.ui;
      navLinks = turn.navLinks;
    } else {
      session.history = state.history;
      session.stage = state.stage;
      session.profile = state.profile;
      session.userId = state.userId;

      // Limite de consultas a MIA (S1-A3) - solo conversacion real, nunca
      // viewDetailId (ver "Mis Beneficios"/"Cerca de ti" en MiaHome.tsx,
      // que deben seguir disponibles sin limite). Se revisa ANTES de
      // tocar el motor/la IA - si esta bloqueado, ni siquiera se llama a
      // handleUserMessage (protege el costo de IA, no solo la UX).
      const quotaCheck = viewDetailId
        ? ({ allowed: true } as const)
        : await checkAndConsumeMiaQuery(session.userId!);

      if (!quotaCheck.allowed) {
        reply = `Usaste tus ${quotaCheck.limit} consultas. MIA vuelve a estar lista para ti a las ${formatHourBogota(quotaCheck.retryAt)} (en ${quotaCheck.cooldownHours} horas).`;
        logLimiteMiaAlcanzado(session.userId!).catch(() => {});
      } else {
        if (!viewDetailId) logConsultaMia(session.userId!, message ?? "").catch(() => {});
        const turn = await session.handleUserMessage(message ?? "", {
          locationPermissionGranted,
          detectedCity,
          lat,
          lng,
          chipSelection,
          viewDetailId,
          suggestionsOnly,
        });
        reply = turn.reply;
        ui = turn.ui;
        navLinks = turn.navLinks;
      }
    }

    const nextState: ClientState = {
      history: session.history,
      stage: session.stage,
      profile: session.profile,
      userId: session.userId,
    };

    return NextResponse.json({ reply, ui, navLinks, state: nextState });
  } catch (err) {
    console.error("Error en /api/mia:", err);
    // S1-A4: mensaje amable (nunca el generico de antes) + alerta
    // registrada para el admin (ver /admin/alertas) - de mejor esfuerzo,
    // nunca bloquea ni demora la respuesta de error al beneficiario.
    logAiFailure(err).catch(() => {});
    return NextResponse.json({ error: AI_FAILURE_USER_MESSAGE }, { status: 500 });
  }
}
