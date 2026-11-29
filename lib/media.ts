import "server-only";
import { del } from "@vercel/blob";
import { BUCKET, db } from "@/lib/supabase/admin";
import { signedUrls } from "@/lib/data";

/** Los videos grandes viven en Vercel Blob (URL pública); el resto en Supabase (ruta privada). */
export const isBlobUrl = (p: string) => /^https:\/\/[\w.-]+\.blob\.vercel-storage\.com\//.test(p);

/** URLs para ver y descargar una lista de rutas de Supabase o URLs de Vercel Blob. */
export async function mediaUrls(paths: (string | null | undefined)[], opts?: { download?: boolean }) {
  const list = paths.filter((p): p is string => !!p);
  const signed = await signedUrls(
    list.filter((p) => !isBlobUrl(p)),
    opts,
  );
  const map = new Map<string, string>();
  for (const p of list) {
    if (isBlobUrl(p)) map.set(p, opts?.download ? `${p}${p.includes("?") ? "&" : "?"}download=1` : p);
    else if (signed.get(p)) map.set(p, signed.get(p)!);
  }
  return map;
}

/** Borra un video viejo (Supabase o Vercel Blob) sin interrumpir si falla. */
export async function removeMedia(p: string | null | undefined) {
  if (!p) return;
  try {
    if (isBlobUrl(p)) await del(p);
    else await db().storage.from(BUCKET).remove([p]);
  } catch (e) {
    console.warn("No se pudo borrar", p, e);
  }
}
