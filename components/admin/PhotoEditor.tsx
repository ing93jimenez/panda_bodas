"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";

type Edit = {
  id: string;
  url: string | null;
  preset: string | null;
  prompt: string | null;
  model: string | null;
  inUse: boolean;
  createdAt: string;
};
type Data = {
  original: { url: string | null; width: number | null; height: number | null };
  edits: Edit[];
};
type Mark = { x: number; y: number; r: number }; // normalizados (0–1, r relativo al ancho)

const PRESETS: { key: string; label: string; icon: string }[] = [
  { key: "luz", label: "Mejorar luz y color", icon: "☀️" },
  { key: "retrato", label: "Retrato profesional", icon: "💄" },
  { key: "bokeh", label: "Fondo desenfocado", icon: "📷" },
  { key: "bn", label: "Blanco y negro", icon: "🖤" },
  { key: "enderezar", label: "Enderezar y encuadrar", icon: "📐" },
];
const LABEL: Record<string, string> = Object.fromEntries([
  ...PRESETS.map((p) => [p.key, p.label]),
  ["quitar", "Quitar lo marcado"],
]);
const SIZES = { S: 0.04, M: 0.07, L: 0.12 } as const;

/** Dibuja los círculos rojos sobre la imagen y la devuelve como JPEG base64 (sin prefijo). */
async function markImage(url: string, marks: Mark[]): Promise<string> {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  ctx.strokeStyle = "#ff0000";
  ctx.lineWidth = Math.max(4, c.width * 0.006);
  for (const m of marks) {
    ctx.beginPath();
    ctx.arc(m.x * c.width, m.y * c.height, m.r * c.width, 0, Math.PI * 2);
    ctx.stroke();
  }
  const out = await new Promise<Blob>((res) =>
    c.toBlob((b) => res(b!), "image/jpeg", 0.88),
  );
  const buf = new Uint8Array(await out.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function shareImage(url: string, name: string) {
  const blob = await (await fetch(url)).blob();
  const file = new File([blob], name, { type: blob.type || "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch {
      /* cerrado */
    }
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
  }
}

export function PhotoEditor({
  photoId,
  photographer,
  onClose,
}: {
  photoId: string;
  photographer: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [selected, setSelected] = useState<string | null>(null); // id de versión o null = original
  const [compare, setCompare] = useState(50);
  const [marking, setMarking] = useState(false);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [size, setSize] = useState<keyof typeof SIZES>("M");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<Data>(`/api/admin/edit?photoId=${photoId}`)
      .then((d) => {
        setData(d);
        setSelected(
          d.edits.find((e) => e.inUse)?.id ?? d.edits.at(-1)?.id ?? null,
        );
      })
      .catch((e) => setError(e.message));
  }, [photoId]);

  const current = data?.edits.find((e) => e.id === selected) ?? null;
  const currentUrl = current?.url ?? data?.original.url ?? null;
  const ratio =
    data?.original.width && data?.original.height
      ? data.original.width / data.original.height
      : 4 / 3;

  async function apply(preset?: string) {
    if (!currentUrl) return;
    if (!preset && !prompt.trim() && !marks.length)
      return setError(
        "Elige una edición, marca algo para quitar o escribe qué cambiar.",
      );
    setError("");
    setBusy("La IA está editando la foto… puede tardar hasta 1 minuto");
    try {
      const markedImage = marks.length
        ? await markImage(currentUrl, marks)
        : undefined;
      const d = await api<Data>("/api/admin/edit", {
        method: "POST",
        json: {
          photoId,
          sourceEditId: current?.id,
          preset,
          prompt: prompt.trim() || undefined,
          markedImage,
        },
      });
      setData(d);
      setSelected(d.edits.at(-1)?.id ?? null);
      setMarks([]);
      setMarking(false);
      setPrompt("");
      setCompare(50);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy("");
  }

  async function act(method: "PATCH" | "DELETE", json: unknown, msg?: string) {
    if (msg && !confirm(msg)) return;
    try {
      const d = await api<Data>("/api/admin/edit", { method, json });
      setData(d);
      setChanged(true);
      if (method === "DELETE") setSelected(d.edits.at(-1)?.id ?? null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function tap(e: React.MouseEvent<HTMLDivElement>) {
    if (!marking || !boxRef.current) return;
    const r = boxRef.current.getBoundingClientRect();
    setMarks((m) => [
      ...m,
      {
        x: (e.clientX - r.left) / r.width,
        y: (e.clientY - r.top) / r.height,
        r: SIZES[size],
      },
    ]);
  }

  const inUseId = data?.edits.find((e) => e.inUse)?.id ?? null;

  return (
    <div className="fixed inset-0 z-50 bg-[#1c1814] text-ivory overflow-y-auto">
      <div className="max-w-3xl mx-auto p-3 pb-10 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <button
            className="rounded-full bg-white/10 px-4 py-2 text-sm"
            onClick={() => onClose()}
            disabled={!!busy}
          >
            ✕ Cerrar
          </button>
          <p className="flex-1 text-sm text-ivory/70 truncate">
            ✨ Editor · foto de {photographer}
          </p>
          {changed && <span className="text-xs text-gold-light">guardado</span>}
        </div>

        {/* Imagen: antes / después con deslizador, o marcado */}
        <div
          ref={boxRef}
          onClick={tap}
          className={`relative w-full rounded-xl overflow-hidden bg-black select-none ${marking ? "cursor-crosshair" : ""}`}
          style={{ aspectRatio: String(ratio) }}
        >
          {data?.original.url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={data.original.url}
              alt="Original"
              className="absolute inset-0 w-full h-full object-contain"
            />
          )}
          {current?.url && !marking && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={current.url}
              alt="Editada"
              className="absolute inset-0 w-full h-full object-contain"
              style={{ clipPath: `inset(0 0 0 ${compare}%)` }}
            />
          )}
          {current?.url && marking && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={current.url}
              alt=""
              className="absolute inset-0 w-full h-full object-contain"
            />
          )}
          {current && !marking && (
            <>
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-white/90 pointer-events-none"
                style={{ left: `${compare}%` }}
              />
              <span className="absolute top-2 left-2 text-[11px] bg-black/60 rounded px-2 py-0.5">
                Antes
              </span>
              <span className="absolute top-2 right-2 text-[11px] bg-black/60 rounded px-2 py-0.5">
                Después
              </span>
            </>
          )}
          {marks.map((m, i) => (
            <span
              key={i}
              className="absolute border-[3px] border-red-500 rounded-full pointer-events-none"
              style={{
                left: `${(m.x - m.r) * 100}%`,
                top: `calc(${m.y * 100}% - ${m.r * 100 * ratio}%)`,
                width: `${m.r * 200}%`,
                aspectRatio: "1",
              }}
            />
          ))}
          {busy && (
            <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-center p-6">
              <p className="shimmer text-sm">{busy}</p>
            </div>
          )}
        </div>
        {marking && (
          <div className="rounded-lg bg-red-500/15 p-3 text-sm flex flex-col gap-2">
            <p>
              Toca sobre la foto lo que quieres quitar (puedes marcar varias
              cosas).
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs">Tamaño del círculo:</span>
              {(Object.keys(SIZES) as (keyof typeof SIZES)[]).map((k) => (
                <button
                  key={k}
                  onClick={() => setSize(k)}
                  className={`rounded-full px-3 py-1 text-xs ${size === k ? "bg-white text-ink" : "bg-white/15"}`}
                >
                  {k === "S" ? "Chico" : k === "M" ? "Mediano" : "Grande"}
                </button>
              ))}
              {marks.length > 0 && (
                <button
                  className="text-xs underline ml-auto"
                  onClick={() => setMarks((m) => m.slice(0, -1))}
                >
                  Deshacer
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button
                className="btn btn-gold py-2 flex-1"
                disabled={!marks.length || !!busy}
                onClick={() => apply("quitar")}
              >
                ✨ Quitar {marks.length || ""} marcado
                {marks.length === 1 ? "" : "s"}
              </button>
              <button
                className="btn btn-outline py-2 text-ivory border-ivory/40"
                disabled={!!busy}
                onClick={() => {
                  setMarking(false);
                  setMarks([]);
                }}
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
        {current && !marking && (
          <input
            type="range"
            min={0}
            max={100}
            value={compare}
            onChange={(e) => setCompare(+e.target.value)}
            aria-label="Comparar antes y después"
          />
        )}

        {/* Versiones */}
        <div
          className={`flex gap-2 overflow-x-auto pb-1 ${marking ? "hidden" : ""}`}
        >
          <button
            onClick={() => setSelected(null)}
            className={`shrink-0 rounded-lg overflow-hidden border-2 ${selected === null ? "border-gold" : "border-transparent"}`}
          >
            {data?.original.url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={data.original.url}
                alt=""
                className="h-16 w-16 object-cover"
              />
            )}
            <span className="block text-[10px] py-0.5">
              Original{inUseId === null ? " ★" : ""}
            </span>
          </button>
          {data?.edits.map((e, i) => (
            <button
              key={e.id}
              onClick={() => setSelected(e.id)}
              className={`shrink-0 rounded-lg overflow-hidden border-2 ${selected === e.id ? "border-gold" : "border-transparent"}`}
              title={e.prompt ?? LABEL[e.preset ?? ""] ?? ""}
            >
              {e.url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={e.url} alt="" className="h-16 w-16 object-cover" />
              )}
              <span className="block text-[10px] py-0.5">
                V{i + 1}
                {e.inUse ? " ★" : ""}
              </span>
            </button>
          ))}
        </div>

        {current && !marking && (
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="w-full text-xs text-ivory/60">
              V{(data?.edits.findIndex((e) => e.id === current.id) ?? 0) + 1}:{" "}
              {current.prompt || LABEL[current.preset ?? ""] || "edición"}
            </span>
            {current.inUse ? (
              <button
                className="btn btn-outline py-1.5 text-ivory border-ivory/40"
                onClick={() => act("PATCH", { photoId, editId: null })}
              >
                ↩︎ Volver a usar el original
              </button>
            ) : (
              <button
                className="btn btn-gold py-1.5"
                onClick={() => act("PATCH", { photoId, editId: current.id })}
              >
                ⭐ Usar esta en el álbum y videos
              </button>
            )}
            <button
              className="btn btn-outline py-1.5 text-ivory border-ivory/40"
              onClick={() =>
                current.url &&
                shareImage(
                  current.url,
                  `boda-editada-${current.id.slice(0, 6)}.png`,
                )
              }
            >
              📲 Guardar / compartir
            </button>
            <button
              className="btn btn-outline py-1.5 text-red-300 border-red-300/40"
              onClick={() =>
                act(
                  "DELETE",
                  { editId: current.id },
                  "¿Borrar esta versión editada? El original no se toca.",
                )
              }
            >
              🗑️
            </button>
          </div>
        )}

        {/* Herramientas */}
        <section
          className={`rounded-xl bg-white/5 p-3 flex flex-col gap-3 ${marking ? "hidden" : ""}`}
        >
          <p className="text-xs text-ivory/60">
            Se edita sobre{" "}
            {current
              ? `la versión V${(data?.edits.findIndex((e) => e.id === current.id) ?? 0) + 1}`
              : "el original"}
            . El original nunca se modifica.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.key}
                disabled={!!busy || marking}
                onClick={() => apply(p.key)}
                className="rounded-xl bg-white/10 hover:bg-white/15 px-3 py-3 text-sm text-left disabled:opacity-40"
              >
                <span className="mr-1">{p.icon}</span> {p.label}
              </button>
            ))}
            <button
              disabled={!!busy}
              onClick={() => {
                setMarking(true);
                setMarks([]);
                boxRef.current?.scrollIntoView({
                  behavior: "smooth",
                  block: "start",
                });
              }}
              className={`rounded-xl px-3 py-3 text-sm text-left ${marking ? "bg-red-500/80" : "bg-white/10 hover:bg-white/15"}`}
            >
              🎯 Quitar personas u objetos
            </button>
          </div>

          {!marking && (
            <div className="flex flex-col gap-2">
              <textarea
                className="input text-ink h-20 text-sm"
                maxLength={600}
                placeholder="O describe el cambio: “quita el vaso de la mesa”, “dale un tono más cálido”, “abre un poco los ojos de la novia”…"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <button
                className="btn btn-gold py-2"
                disabled={!prompt.trim() || !!busy}
                onClick={() => apply()}
              >
                ✨ Aplicar cambio
              </button>
            </div>
          )}
          {error && <p className="text-sm text-red-300 break-words">{error}</p>}
          <p className="text-[11px] text-ivory/50">
            Edición con IA (Gemini). Cada edición cuesta unos centavos de dólar
            y tarda entre 15 y 60 segundos.
          </p>
        </section>
      </div>
    </div>
  );
}
