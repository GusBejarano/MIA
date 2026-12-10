"use server";

import { redirect } from "next/navigation";
import { createAdminAuthServerClient } from "@/lib/admin/supabaseAuthServer";

// Paso intermedio exclusivo del flujo de recuperacion de contraseña: un
// link de recovery deja la sesion en aal1 (password/recovery verificado,
// TOTP no), pero Supabase exige aal2 para poder llamar
// auth.updateUser({password}) en cuanto el usuario ya tiene un factor TOTP
// verificado ("AAL2 session is required to update email or password when
// MFA is enabled"). Este paso solo eleva la sesion a aal2 confirmando el
// codigo de 6 digitos - no es el mismo paso de /admin/login (que ya
// resuelve su propio reto TOTP inline), este vive aparte porque aqui el
// siguiente destino es /admin/set-password, no /admin.
export async function verifyMfaForRecoveryAction(
  _prevState: { error?: string } | undefined,
  formData: FormData
): Promise<{ error?: string } | undefined> {
  const factorId = String(formData.get("factorId") ?? "");
  const code = String(formData.get("code") ?? "");

  const supabase = await createAdminAuthServerClient();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) {
    return { error: "Código incorrecto, intenta de nuevo." };
  }

  redirect("/admin/set-password");
}
