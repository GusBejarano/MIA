import { NextRequest, NextResponse } from "next/server";
import {
  getOrCreateUser,
  saveProfileFieldValue,
  recordProfileFieldAnswered,
  getCurrentPolicyVersion,
  savePolicyAcceptance,
  logRegistroIniciado,
} from "@/lib/mia/store";

// Arranque del onboarding v2 (dev 2.5, OnB-1): identifica/crea al usuario
// por telefono y, si ya trae el nombre (a diferencia del phone-gate
// actual), lo guarda de una vez y lo saca de la rotacion de aprendizaje de
// perfil (parseProfileAnswer/selectPendingProfileField) - si no se hace
// esto, MIA volveria a preguntar el nombre despues como si nunca se
// hubiera dado. Fuera del flujo de turnos de chat, mismo patron que
// /api/mia/declare-relation.
//
// Sprint 1 (S1-A1): tambien registra la aceptacion de la politica de
// datos, para la pantalla de bienvenida (usuario nuevo) y para el gate
// de version nueva (usuario que regresa, ver MiaHome.tsx) - mismo
// endpoint para ambos casos, `name` queda ausente en el segundo.
type RequestBody = { phone: string; name?: string; acceptPolicy?: boolean };

export async function POST(req: NextRequest) {
  let body: RequestBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON invalido" }, { status: 400 });
  }

  const phone = body.phone?.trim();
  const name = body.name?.trim();

  if (!phone) {
    return NextResponse.json({ error: "Datos invalidos" }, { status: 400 });
  }

  // La casilla es obligatoria en ambas pantallas que llaman esta ruta - si
  // no viene marcada, nunca se registra la aceptacion (nunca se asume).
  if (body.acceptPolicy !== true) {
    return NextResponse.json(
      { error: "Acepta la política para continuar" },
      { status: 400 }
    );
  }

  try {
    const user = await getOrCreateUser(phone);
    if (name) {
      await saveProfileFieldValue(user.id, "name", name);
      await recordProfileFieldAnswered(user.id, "name");
    }
    const policyVersion = await getCurrentPolicyVersion();
    await savePolicyAcceptance(user.id, policyVersion);
    // Embudo (S1-A5) - de mejor esfuerzo, nunca bloquea el registro real.
    logRegistroIniciado(user.id).catch((err) => {
      console.error("No se pudo registrar registro_iniciado (no bloqueante):", err);
    });
    return NextResponse.json({ ok: true, userId: user.id });
  } catch (err) {
    console.error("Error en /api/mia/onboarding/start:", err);
    return NextResponse.json({ error: "No se pudo iniciar el onboarding" }, { status: 500 });
  }
}
