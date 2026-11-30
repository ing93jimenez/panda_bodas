import "server-only";
import { GoogleGenAI } from "@google/genai";
import { env } from "@/lib/env";
import type { ImageData } from "./prompt";

/** Ediciones de un toque. Las instrucciones van en inglés: los modelos de imagen las siguen mejor. */
export const PRESETS = {
  luz: {
    label: "Mejorar luz y color",
    prompt:
      "Professionally retouch this wedding photo like a high-end wedding photographer in Lightroom: correct exposure and white balance, " +
      "recover shadows and highlights, natural and vibrant but not oversaturated colors, gentle contrast, reduce noise and slightly sharpen.",
  },
  retrato: {
    label: "Retrato profesional",
    prompt:
      "Retouch this wedding photo like a professional portrait retoucher: flattering soft light on faces, natural skin retouching that keeps " +
      "skin texture (reduce blemishes and shine only), subtly brighten eyes and teeth, crisp focus on faces, pleasant warm tones.",
  },
  bokeh: {
    label: "Fondo desenfocado",
    prompt:
      "Make it look shot with an 85mm f/1.8 portrait lens: keep the main people perfectly sharp and blur the background with natural, " +
      "realistic bokeh. Improve lighting slightly.",
  },
  bn: {
    label: "Blanco y negro elegante",
    prompt:
      "Convert into an elegant fine-art black and white wedding photograph with rich deep blacks, clean whites, smooth tonal gradation and subtle film grain.",
  },
  enderezar: {
    label: "Enderezar y encuadrar",
    prompt:
      "Straighten the horizon and vertical lines, and improve the framing with a slight, tasteful crop following the rule of thirds. " +
      "Do not cut off heads, hands or important people.",
  },
  quitar: {
    label: "Quitar lo marcado",
    prompt:
      "Remove every person or object that is marked with a red circle, and remove the red circles themselves. Fill the removed areas " +
      "with realistic background that seamlessly matches the surrounding scene (same lighting, perspective and textures).",
  },
} as const;
export type PresetKey = keyof typeof PRESETS;

const KEEP =
  "IMPORTANT: this is a real photo of real people at a wedding. Keep the same people with exactly the same faces, identity, " +
  "expressions, body shapes, clothing and poses, and keep the scene and composition, except for the requested change. " +
  "The result must be photorealistic, with no added text, watermarks, borders or new elements.";

export function buildEditPrompt(opts: { preset?: PresetKey; prompt?: string; marked?: boolean }): string {
  const parts: string[] = [];
  if (opts.preset) parts.push(PRESETS[opts.preset].prompt);
  if (opts.marked && opts.preset !== "quitar") parts.push(PRESETS.quitar.prompt);
  if (opts.prompt?.trim()) parts.push(`Requested change (written by the couple, in Spanish): «${opts.prompt.trim()}».`);
  parts.push(KEEP);
  return parts.join("\n\n");
}

const RATIOS: [string, number][] = [
  ["1:1", 1],
  ["2:3", 2 / 3],
  ["3:2", 3 / 2],
  ["3:4", 3 / 4],
  ["4:3", 4 / 3],
  ["9:16", 9 / 16],
  ["16:9", 16 / 9],
];
/** Proporción soportada más cercana a la de la foto (para no deformarla). */
export function nearestRatio(w?: number | null, h?: number | null): string | undefined {
  if (!w || !h) return undefined;
  const r = w / h;
  return RATIOS.reduce((best, cur) => (Math.abs(cur[1] - r) < Math.abs(best[1] - r) ? cur : best))[0];
}

export interface EditResult {
  bytes: Buffer;
  mimeType: string;
  model: string;
}

let client: GoogleGenAI | null = null;

/** Edita una foto con Gemini. Prueba el modelo principal y, si falla, el de respaldo. */
export async function editImage(image: ImageData, prompt: string, aspectRatio?: string): Promise<EditResult> {
  const apiKey = env.geminiKey();
  if (!apiKey) throw new Error("GEMINI_API_KEY no configurada");
  client ??= new GoogleGenAI({ apiKey });

  const errors: string[] = [];
  for (const model of env.geminiImageModels()) {
    try {
      const res = await client.models.generateContent({
        model,
        contents: [{ role: "user", parts: [{ inlineData: { mimeType: image.mediaType, data: image.b64 } }, { text: prompt }] }],
        config: {
          responseModalities: ["IMAGE", "TEXT"],
          imageConfig: { imageSize: "2K", ...(aspectRatio && { aspectRatio }) },
        },
      });
      const parts = res.candidates?.[0]?.content?.parts ?? [];
      const img = parts.find((p) => p.inlineData?.data);
      if (img?.inlineData?.data) {
        return { bytes: Buffer.from(img.inlineData.data, "base64"), mimeType: img.inlineData.mimeType || "image/png", model };
      }
      const text = parts.map((p) => p.text).filter(Boolean).join(" ").slice(0, 200);
      const reason = res.candidates?.[0]?.finishReason;
      errors.push(`${model}: no devolvió imagen${reason ? ` (${reason})` : ""}${text ? ` — ${text}` : ""}`);
    } catch (e) {
      errors.push(`${model}: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}`);
    }
  }
  throw new Error(errors.join(" | "));
}
