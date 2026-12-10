import { redirect } from "next/navigation";
import { createAdminAuthServerClient } from "@/lib/admin/supabaseAuthServer";
import VerifyForm from "./VerifyForm";

export default async function MfaVerifyPage() {
  const supabase = await createAdminAuthServerClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/admin/login");

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal2") {
    redirect("/admin/set-password");
  }

  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verifiedTotp = factors?.totp.find((f) => f.status === "verified");
  if (!verifiedTotp) {
    // Sin factor TOTP verificado no hay nada que confirmar aqui - es el
    // caso de primer ingreso, que ya resuelve /admin/set-password solo.
    redirect("/admin/set-password");
  }

  return (
    <div className="mx-auto mt-24 max-w-sm px-4">
      <h1 className="mb-1 text-xl font-bold text-zinc-900">Confirma tu identidad</h1>
      <p className="mb-6 text-sm text-zinc-500">
        Antes de definir tu contraseña nueva, escribe el código de tu app de verificación en dos
        pasos.
      </p>
      <VerifyForm factorId={verifiedTotp.id} />
    </div>
  );
}
