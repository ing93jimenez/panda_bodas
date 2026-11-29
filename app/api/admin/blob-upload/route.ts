import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { isAdmin } from "@/lib/auth";
import { fail } from "@/lib/http";

/**
 * Autoriza al navegador del admin a subir videos directo a Vercel Blob
 * (sin el límite de 50 MB del almacenamiento gratuito de Supabase).
 */
export async function POST(req: Request) {
  const body = (await req.json()) as HandleUploadBody;
  try {
    const json = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!(await isAdmin())) throw new Error("No autorizado");
        if (!/^videos\/[\w.-]+\.(mp4|webm|mov)$/.test(pathname)) throw new Error("Ruta inválida");
        return {
          allowedContentTypes: ["video/mp4", "video/webm", "video/quicktime"],
          maximumSizeInBytes: 1024 * 1024 * 1024, // 1 GB
          addRandomSuffix: true,
        };
      },
    });
    return Response.json(json);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "No se pudo autorizar la subida", 400);
  }
}
