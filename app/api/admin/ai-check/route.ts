import { connection } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { isAdmin } from "@/lib/auth";
import { env } from "@/lib/env";
import { db } from "@/lib/supabase/admin";
import { getEvent, loadImage, getRefs } from "@/lib/data";
import { scoreWithClaude } from "@/lib/ai/claude";
import { scoreWithGemini } from "@/lib/ai/gemini";
import { fail, ok } from "@/lib/http";
import { GoogleGenAI } from "@google/genai";

export const maxDuration = 60;

function pinOk(pin: string | null) {
  if (!pin) return false;
  const a = Buffer.from(pin);
  const b = Buffer.from(env.adminPin());
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Prueba real de las dos IA con una foto de la boda (no guarda nada).
 * Sirve para confirmar que Gemini responde antes de necesitarlo como respaldo.
 */
export async function GET(req: Request) {
  await connection();
  if (!(await isAdmin()) && !pinOk(new URL(req.url).searchParams.get("pin"))) return fail("No autorizado", 401);

  const { data: photo } = await db()
    .from("photos")
    .select("storage_path")
    .is("deleted_at", null)
    .eq("status", "scored")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!photo) return fail("No hay fotos para probar", 404);

  const [image, refs, event] = await Promise.all([loadImage(photo.storage_path), getRefs(), getEvent()]);
  const input = { image, refs, context: event.ai_context };

  async function run(name: string, fn: typeof scoreWithClaude, model: string) {
    const t0 = Date.now();
    try {
      const r = await fn(input);
      return { name, model, ok: true, ms: Date.now() - t0, result: r };
    } catch (e) {
      return { name, model, ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e) };
    }
  }

  const [gemini, claude] = await Promise.all([
    run("gemini", scoreWithGemini, env.geminiModel()),
    run("claude", scoreWithClaude, env.claudeModel()),
  ]);
  // Modelos de Gemini disponibles con esta clave (para elegir uno válido).
  let geminiModels: string[] = [];
  try {
    const g = new GoogleGenAI({ apiKey: env.geminiKey()! });
    const pager = await g.models.list({ config: { pageSize: 200 } });
    for await (const m of pager) {
      if (m.supportedActions?.includes("generateContent") && m.name) geminiModels.push(m.name.replace("models/", ""));
    }
    geminiModels = geminiModels.filter((n) => n.includes("flash") || n.includes("pro"));
  } catch (e) {
    geminiModels = [`error: ${e instanceof Error ? e.message : String(e)}`];
  }
  return ok({ refs: refs.length, gemini, claude, geminiModels });
}
