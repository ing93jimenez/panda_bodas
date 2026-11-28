import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { db, BUCKET } from "@/lib/supabase/admin";
import { getEvent } from "@/lib/data";
import { AUDIO_EXT } from "@/lib/messages";
import { fail, ok } from "@/lib/http";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("upload-url"), contentType: z.string().max(60) }),
  z.object({
    action: z.literal("set"),
    path: z.string().regex(/^songs\/[0-9a-f-]{36}\.(m4a|aac|webm|ogg|mp3)$/),
    name: z.string().trim().min(1).max(120),
  }),
]);

/** Canción guardada una sola vez para todos los videos. */
export async function POST(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Datos inválidos");
  const b = parsed.data;

  if (b.action === "upload-url") {
    const ext = AUDIO_EXT[b.contentType];
    if (!ext) return fail("Formato de audio no soportado (usa MP3 o M4A)");
    const path = `songs/${randomUUID()}.${ext}`;
    const { data, error } = await db().storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) return fail("No se pudo preparar la subida", 500);
    return ok({ path: data.path, token: data.token });
  }

  const event = await getEvent();
  const { error } = await db().from("event").update({ song_path: b.path, song_name: b.name }).eq("id", 1);
  if (error) return fail(error.message, 500);
  if (event.song_path && event.song_path !== b.path) await db().storage.from(BUCKET).remove([event.song_path]);
  return ok({ ok: true });
}
