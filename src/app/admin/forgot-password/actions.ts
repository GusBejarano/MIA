"use server";

import { createAdminAuthServerClient } from "@/lib/admin/supabaseAuthServer";

export type ForgotPasswordState = { sent: boolean; error?: string };

// resetPasswordForEmail (a diferencia de admin.generateLink/inviteUserByEmail)
// es un metodo invocado por el cliente - soporta flujo PKCE (?code=, no
// token en el hash) y por eso redirige a /admin/auth/callback, no a
// /admin/auth/confirm. Esto exige que el link del correo se abra en el
// MISMO navegador/dispositivo donde se pidio la recuperacion (el
// code_verifier de PKCE vive en una cookie de esa sesion) - no sirve para
// mandarle el link a otra persona en otro dispositivo, a diferencia de una
// invitacion nueva (ver src/app/admin/users/actions.ts).
export async function forgotPasswordAction(
  _prevState: ForgotPasswordState | undefined,
  formData: FormData
): Promise<ForgotPasswordState> {
  const email = String(formData.get("email") ?? "").trim();
  if (!email) {
    return { sent: false, error: "Escribe tu correo." };
  }

  const supabase = await createAdminAuthServerClient();
  const redirectBase =
    process.env.ADMIN_INVITE_REDIRECT_URL || "https://descuentosinteligentes.com";

  await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${redirectBase.replace(/\/$/, "")}/admin/auth/callback`,
  });

  // Siempre se responde igual exista o no el correo en admin_users - no
  // revelar si un correo esta o no registrado como admin/analista.
  return { sent: true };
}
