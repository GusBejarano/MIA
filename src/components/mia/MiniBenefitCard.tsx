import BenefitThumbnail from "@/components/mia/BenefitThumbnail";

/**
 * Tarjeta compacta para comparar "Actual" vs "Propuesta" lado a lado en el admin
 * (correccion de producto DI-TECH-S1.2, 2026-12-11, seccion 3). No es una copia del
 * carrusel real (BenefitCarousel.tsx) - ese componente no tiene forma de resaltar un
 * campo que cambio ni de mostrarse dos veces lado a lado (es parte de un mensaje de
 * chat, no un elemento reutilizable para comparacion), asi que esto es un componente
 * compartido nuevo que reusa la misma pieza real de imagen (BenefitThumbnail).
 */

/**
 * Copia local (deliberada) de extractMaxDiscountPercent (src/lib/mia/discovery.ts) - esa
 * funcion vive en un archivo que importa supabaseClient.ts a nivel de modulo, el cual
 * lanza un error si se carga en el navegador (protege la service_role key). Este
 * componente es "use client" (vive dentro de VigilantePanel.tsx), asi que no puede
 * importar discovery.ts sin arrastrar esa cadena - mismo patron que suggestScope en
 * VigilantePanel.tsx. Misma heuristica exacta: el % mas alto de "N%" en el texto libre,
 * null si no hay ninguno (nunca se inventa un numero).
 */
function extractMaxDiscountPercent(conditions: string | null): number | null {
  if (!conditions) return null;
  const matches = conditions.match(/\d{1,3}\s*%/g);
  if (!matches) return null;
  const values = matches.map((m) => parseInt(m, 10)).filter((n) => Number.isFinite(n) && n > 0 && n <= 100);
  if (values.length === 0) return null;
  return Math.max(...values);
}
export default function MiniBenefitCard({
  title,
  tagText,
  imageUrl,
  conditions,
  city,
  highlight,
}: {
  title: string;
  tagText: string;
  imageUrl: string | null;
  conditions: string | null;
  city: string | null;
  highlight?: { discount?: boolean; title?: boolean; tag?: boolean; city?: boolean };
}) {
  const discountPercent = extractMaxDiscountPercent(conditions);

  return (
    <div className="flex w-full flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left shadow-sm">
      <div className="relative h-24 w-full">
        <BenefitThumbnail imageUrl={imageUrl} title={title} className="h-full w-full" />
        {discountPercent !== null && (
          <span
            className={`absolute left-1.5 top-1.5 rounded-md bg-mia-violet/90 px-1.5 py-0.5 text-[10px] font-extrabold text-white ${
              highlight?.discount ? "ring-4 ring-red-600" : ""
            }`}
          >
            Hasta {discountPercent}%
          </span>
        )}
      </div>
      <div className="space-y-0.5 px-2.5 py-2">
        <span
          className={`inline-block rounded-md bg-zinc-100 px-1.5 py-0.5 text-[9px] font-bold text-zinc-600 ${
            highlight?.tag ? "ring-2 ring-red-600" : ""
          }`}
        >
          {tagText || "—"}
        </span>
        <div className={`line-clamp-2 text-xs font-bold leading-tight text-mia-ink ${highlight?.title ? "rounded bg-red-50 ring-2 ring-red-600" : ""}`}>
          {title}
        </div>
        {city && (
          <div className={`flex items-center gap-1 text-[10px] text-zinc-400 ${highlight?.city ? "rounded bg-red-50 ring-2 ring-red-600" : ""}`}>
            <svg viewBox="0 0 20 20" width="9" height="9" fill="currentColor" aria-hidden>
              <path d="M10 1.5c-3 0-5.5 2.4-5.5 5.5 0 4 5.5 11.5 5.5 11.5S15.5 11 15.5 7c0-3.1-2.5-5.5-5.5-5.5Zm0 7.5a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z" />
            </svg>
            {city}
          </div>
        )}
      </div>
    </div>
  );
}
