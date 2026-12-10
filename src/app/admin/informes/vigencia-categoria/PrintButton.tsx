"use client";

export default function PrintButton() {
  return (
    <button className="rounded bg-zinc-900 px-3 py-1 text-sm text-white" onClick={() => window.print()}>
      Imprimir / Guardar como PDF
    </button>
  );
}
