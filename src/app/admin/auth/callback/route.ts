import { NextResponse, type NextRequest } from "next/server";
import { createAdminAuthServerClient } from "@/lib/admin/supabaseAuthServer";

// Recibe el link de invitacion/recuperacion que manda Supabase Auth por
// correo (flujo PKCE: llega con ?code=..., no con el token en el hash) y lo
// canjea por una sesion real de cookies. Un usuario recien invitado (sin
// TOTP todavia) va directo a set-password. Pero un usuario que ya tenia
// TOTP verificado (caso de "olvidaste tu contraseña") queda en una sesion
// aal1 - Supabase exige aal2 para poder cambiar la contraseña en cuanto hay
// MFA activo ("AAL2 session is required..."), asi que primero pasa por
// /admin/mfa/verify a confirmar su codigo de 6 digitos.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");

  if (code) {
    const supabase = await createAdminAuthServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      return NextResponse.redirect(
        new URL(`/admin/login?error=${encodeURIComponent(error.message)}`, request.url)
      );
    }

    const { data: factors } = await supabase.auth.mfa.listFactors();
    if (factors?.totp.some((f) => f.status === "verified")) {
      return NextResponse.redirect(new URL("/admin/mfa/verify", request.url));
    }
  }

  return NextResponse.redirect(new URL("/admin/set-password", request.url));
}
