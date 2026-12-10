"use client";

import Link from "next/link";
import { useActionState } from "react";
import { forgotPasswordAction, type ForgotPasswordState } from "./actions";

export default function ForgotPasswordPage() {
  const [state, formAction, pending] = useActionState<ForgotPasswordState | undefined, FormData>(
    forgotPasswordAction,
    undefined
  );

  if (state?.sent) {
    return (
      <div className="mx-auto mt-24 max-w-sm px-4 text-center">
        <h1 className="mb-1 text-xl font-bold text-zinc-900">Revisa tu correo</h1>
        <p className="mb-6 text-sm text-zinc-500">
          Si ese correo tiene una cuenta en el panel, te llegó un link para definir una contraseña
          nueva. Ábrelo desde este mismo navegador.
        </p>
        <Link href="/admin/login" className="text-sm font-semibold text-zinc-900 underline">
          Volver a iniciar sesión
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto mt-24 max-w-sm px-4">
      <h1 className="mb-1 text-xl font-bold text-zinc-900">Recuperar contraseña</h1>
      <p className="mb-6 text-sm text-zinc-500">
        Escribe el correo de tu cuenta del panel y te mandamos un link para definir una contraseña
        nueva.
      </p>
      <form action={formAction} className="flex flex-col gap-3">
        <input
          type="email"
          name="email"
          placeholder="Correo"
          required
          autoComplete="username"
          className="rounded-lg border border-zinc-300 px-3 py-2 text-sm"
        />
        {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
        <button
          type="submit"
          disabled={pending}
          className="rounded-lg bg-zinc-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          {pending ? "Enviando..." : "Mandar link"}
        </button>
        <Link href="/admin/login" className="text-center text-sm text-zinc-500 underline">
          Volver a iniciar sesión
        </Link>
      </form>
    </div>
  );
}
