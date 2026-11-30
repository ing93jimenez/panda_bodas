import { connection } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { db } from "@/lib/supabase/admin";
import { loadImage } from "@/lib/data";
import { buildEditPrompt, editImage, nearestRatio } from "@/lib/ai/edit";
import { fail, ok } from "@/lib/http";

export const maxDuration = 300;

/** TEMPORAL: prueba real de edición con Gemini (no guarda nada). */
export async function GET(req: Request) {
  await connection();
  const pin = new URL(req.url).searchParams.get("pin") ?? "";
  const a = Buffer.from(pin);
  const b = Buffer.from(env.adminPin());
  if (a.length !== b.length || !timingSafeEqual(a, b)) return fail("No autorizado", 401);
  const { data: photo } = await db()
    .from("photos")
    .select("storage_path,width,height")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!photo) return fail("Sin fotos", 404);
  const t0 = Date.now();
  try {
    const out = await editImage(await loadImage(photo.storage_path), buildEditPrompt({ preset: "luz" }), nearestRatio(photo.width, photo.height));
    return ok({ ok: true, model: out.model, mime: out.mimeType, kb: Math.round(out.bytes.length / 1024), seconds: (Date.now() - t0) / 1000 });
  } catch (e) {
    return ok({ ok: false, seconds: (Date.now() - t0) / 1000, error: e instanceof Error ? e.message : String(e) });
  }
}
