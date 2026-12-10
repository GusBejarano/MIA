import { redirect } from "next/navigation";
import { createAdminAuthServerClient } from "@/lib/admin/supabaseAuthServer";
import LoginForm from "./LoginForm";

export default async function AdminLoginPage() {
  // Si ya hay una sesion completamente verificada (aal2 - password + TOTP),
  // no tiene sentido mostrar el formulario de login de nuevo - manda
  // directo al panel. OJO: no basta con "hay sesion" a secas, porque un
  // usuario a mitad del login (ya paso password, aal1, esperando el codigo
  // TOTP) tambien tiene sesion - por eso se exige aal2 especificamente, para
  // no romper ese segundo paso del flujo.
  const supabase = await createAdminAuthServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel === "aal2") {
      redirect("/admin");
    }

    // Ya paso password (aal1) pero quedo a medio camino del segundo paso -
    // una recarga completa del navegador (senal lenta, pestana recien
    // reanudada, etc.) pierde el estado en memoria de LoginForm y, sin
    // esto, lo regresaba al formulario de correo/contraseña como si nada
    // hubiera pasado, aunque el password ya estuviera validado en el
    // servidor. Se reconstruye el paso correcto desde la sesion real en
    // vez de confiar solo en el estado del cliente.
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const verifiedTotp = factors?.totp.find((f) => f.status === "verified");
    if (verifiedTotp) {
      return <LoginForm initialState={{ step: "totp", factorId: verifiedTotp.id }} />;
    }
  }

  return <LoginForm />;
}
