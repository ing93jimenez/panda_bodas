import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { db, BUCKET } from "@/lib/supabase/admin";
import { getEvent } from "@/lib/data";
import { fail, ok } from "@/lib/http";
import { removeMedia } from "@/lib/media";

/** Ruta en Supabase o URL pública de Vercel Blob (videos grandes). */
const PATH = /^(videos\/[0-9a-f-]{36}\.(mp4|webm)|https:\/\/[\w.-]+\.public\.blob\.vercel-storage\.com\/videos\/[\w.-]+\.(mp4|webm|mov))$/;
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("upload-url"), ext: z.enum(["mp4", "webm"]) }),
  /** Video final: se publica al terminar el evento y define el Top que ven todos. */
  z.object({
    action: z.literal("publish"),
    path: z.string().regex(PATH),
    photoIds: z.array(z.uuid()).min(1).max(50),
  }),
  /** Video en vivo: se reproduce en el proyector durante la fiesta (no revela resultados). */
  z.object({ action: z.literal("live"), path: z.string().regex(PATH) }),
  /** Volver a reproducir en el proyector el último video en vivo. */
  z.object({ action: z.literal("replay") }),
  /** Quitar el video en vivo del proyector. */
  z.object({ action: z.literal("stop") }),
]);

export async function POST(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Datos inválidos");
  const b = parsed.data;
  const now = new Date().toISOString();

  if (b.action === "upload-url") {
    const path = `videos/${randomUUID()}.${b.ext}`;
    const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) return fail("No se pudo preparar la subida del video", 500);
    return ok({ path: data.path, token: data.token });
  }

  const event = await getEvent();

  if (b.action === "live") {
    const { error } = await db()
      .from("event")
      .update({ live_video_path: b.path, live_video_at: now, updated_at: now })
      .eq("id", 1);
    if (error) return fail(error.message, 500);
    // Se borra el video en vivo anterior para no llenar el almacenamiento gratuito.
    if (event.live_video_path && event.live_video_path !== b.path && event.live_video_path !== event.video_path)
      await removeMedia(event.live_video_path);
    return ok({ ok: true });
  }

  if (b.action === "replay") {
    if (!event.live_video_path) return fail("Aún no hay un video en vivo", 404);
    await db().from("event").update({ live_video_at: now }).eq("id", 1);
    return ok({ ok: true });
  }

  if (b.action === "stop") {
    await db().from("event").update({ live_video_at: null }).eq("id", 1);
    return ok({ ok: true });
  }

  // Publicar el video final: el Top que ven los invitados son exactamente las fotos del video.
  if (event.status !== "ended")
    return fail("El video final se publica después de “Terminar evento”. Durante la fiesta usa “Mostrar en el proyector”.", 409);
  const { error } = await db()
    .from("event")
    .update({
      video_path: b.path,
      top_photo_ids: b.photoIds,
      top_count: b.photoIds.length,
      updated_at: now,
    })
    .eq("id", 1);
  if (error) return fail(error.message, 500);
  return ok({ ok: true });
}
