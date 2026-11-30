import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { db, BUCKET } from "@/lib/supabase/admin";
import { loadImage, signedUrls } from "@/lib/data";
import { buildEditPrompt, editImage, nearestRatio, PRESETS, type PresetKey } from "@/lib/ai/edit";
import type { MediaType } from "@/lib/ai/prompt";
import { fail, ok } from "@/lib/http";

// Editar una foto con IA puede tardar 20–90 s.
export const maxDuration = 300;

const presetKeys = Object.keys(PRESETS) as [PresetKey, ...PresetKey[]];
const Create = z
  .object({
    photoId: z.uuid(),
    /** Editar sobre una versión anterior (si no, sobre el original). */
    sourceEditId: z.uuid().optional(),
    preset: z.enum(presetKeys).optional(),
    prompt: z.string().trim().max(600).optional(),
    /** Imagen con círculos rojos sobre lo que hay que quitar (JPEG en base64, sin prefijo). */
    markedImage: z.string().max(6_000_000).optional(),
  })
  .refine((b) => b.preset || b.prompt || b.markedImage, "Elige una edición o escribe qué cambiar");
const Use = z.object({ photoId: z.uuid(), editId: z.uuid().nullable() });
const Remove = z.object({ editId: z.uuid() });

async function listFor(photoId: string) {
  const [{ data: photo }, { data: edits }] = await Promise.all([
    db().from("photos").select("id,storage_path,edited_path,width,height").eq("id", photoId).maybeSingle(),
    db().from("photo_edits").select("*").eq("photo_id", photoId).order("created_at"),
  ]);
  if (!photo) return null;
  const urls = await signedUrls([photo.storage_path, ...(edits ?? []).map((e) => e.storage_path)]);
  return {
    original: { url: urls.get(photo.storage_path) ?? null, width: photo.width, height: photo.height },
    edits: (edits ?? []).map((e) => ({
      id: e.id,
      url: urls.get(e.storage_path) ?? null,
      preset: e.preset,
      prompt: e.prompt,
      model: e.model,
      inUse: e.storage_path === photo.edited_path,
      createdAt: e.created_at,
    })),
  };
}

export async function GET(req: Request) {
  await connection();
  const denied = await requireAdmin();
  if (denied) return denied;
  const photoId = new URL(req.url).searchParams.get("photoId") ?? "";
  if (!z.uuid().safeParse(photoId).success) return fail("Foto inválida");
  const data = await listFor(photoId);
  return data ? ok(data) : fail("No existe la foto", 404);
}

export async function POST(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = Create.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Datos inválidos");
  const b = parsed.data;

  const { data: photo } = await db().from("photos").select("id,storage_path,width,height").eq("id", b.photoId).maybeSingle();
  if (!photo) return fail("No existe la foto", 404);

  let sourcePath = photo.storage_path as string;
  if (b.sourceEditId) {
    const { data: src } = await db()
      .from("photo_edits")
      .select("storage_path")
      .eq("id", b.sourceEditId)
      .eq("photo_id", b.photoId)
      .maybeSingle();
    if (!src) return fail("No existe esa versión", 404);
    sourcePath = src.storage_path;
  }

  const image = b.markedImage
    ? { b64: b.markedImage, mediaType: "image/jpeg" as MediaType }
    : await loadImage(sourcePath);
  const prompt = buildEditPrompt({ preset: b.preset, prompt: b.prompt, marked: !!b.markedImage });

  try {
    const out = await editImage(image, prompt, nearestRatio(photo.width, photo.height));
    const ext = out.mimeType.includes("png") ? "png" : out.mimeType.includes("webp") ? "webp" : "jpg";
    const path = `edits/${b.photoId}/${randomUUID()}.${ext}`;
    const { error: upErr } = await db()
      .storage.from(BUCKET)
      .upload(path, out.bytes, { contentType: out.mimeType, upsert: false });
    if (upErr) throw new Error(`No se pudo guardar la edición: ${upErr.message}`);
    const { error } = await db().from("photo_edits").insert({
      photo_id: b.photoId,
      source_edit_id: b.sourceEditId ?? null,
      storage_path: path,
      preset: b.preset ?? (b.markedImage ? "quitar" : null),
      prompt: b.prompt ?? null,
      model: out.model,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/429|quota|RESOURCE_EXHAUSTED/i.test(msg))
      return fail(
        "Tu cuenta de Gemini no tiene cuota para editar imágenes. Activa la facturación en aistudio.google.com → Get API key → tu proyecto → “Set up billing”, y vuelve a intentar.",
        402,
      );
    return fail(`La IA no pudo editar la foto: ${msg}`, 502);
  }
  return ok(await listFor(b.photoId));
}

/** Elegir qué versión se usa en el álbum, el Top, los videos y las descargas (null = original). */
export async function PATCH(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = Use.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Datos inválidos");
  let path: string | null = null;
  if (parsed.data.editId) {
    const { data } = await db()
      .from("photo_edits")
      .select("storage_path")
      .eq("id", parsed.data.editId)
      .eq("photo_id", parsed.data.photoId)
      .maybeSingle();
    if (!data) return fail("No existe esa versión", 404);
    path = data.storage_path;
  }
  await db().from("photos").update({ edited_path: path }).eq("id", parsed.data.photoId);
  return ok(await listFor(parsed.data.photoId));
}

/** Borra una versión editada (el original nunca se borra). */
export async function DELETE(req: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const parsed = Remove.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("Datos inválidos");
  const { data: edit } = await db().from("photo_edits").select("*").eq("id", parsed.data.editId).maybeSingle();
  if (!edit) return fail("No existe esa versión", 404);
  await db().from("photos").update({ edited_path: null }).eq("id", edit.photo_id).eq("edited_path", edit.storage_path);
  await db().from("photo_edits").delete().eq("id", edit.id);
  await db().storage.from(BUCKET).remove([edit.storage_path]);
  return ok(await listFor(edit.photo_id));
}
