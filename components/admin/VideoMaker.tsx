"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { browserDb } from "@/lib/supabase/browser";
import { upload as blobUpload } from "@vercel/blob/client";
import { buildSegments, estimateDuration, renderVideo, type VideoFormat } from "@/lib/video/render";
import { useFeaturedMessages } from "@/components/FeaturedMessages";
import type { AdminState } from "./types";

function formatDate(d: string | null) {
  if (!d) return undefined;
  return new Date(`${d}T12:00:00`).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" });
}

export function VideoMaker({ state, onDone }: { state: AdminState; onDone: () => void }) {
  const ranked = state.photos.filter((p) => p.rank != null && p.url).sort((a, b) => a.rank! - b.rank!);
  const max = Math.min(50, ranked.length);
  const [count, setCount] = useState(Math.min(20, max));
  const [format, setFormat] = useState<VideoFormat>("16:9");
  /** Duración total deseada del video, en segundos (3 minutos por defecto). */
  const [duration, setDuration] = useState(180);
  const [useSong, setUseSong] = useState(true);
  const [music, setMusic] = useState<File | null>(null);
  const [songBusy, setSongBusy] = useState("");
  const ended = state.event.status === "ended";
  const [progress, setProgress] = useState<{ f: number; label: string } | null>(null);
  const [result, setResult] = useState<{ url: string; blob: Blob; ext: string; mime: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const featured = useFeaturedMessages(60000);
  const [withMessages, setWithMessages] = useState(true);
  const usedMessages = withMessages ? featured : [];
  const segmentCount = buildSegments(Math.min(count, max), usedMessages.length).length;
  // El tiempo se reparte entre las fotos (y dedicatorias): más tiempo por foto si son pocas.
  const fixed = estimateDuration(0, 0); // portada + cierre
  const spp = Math.min(20, Math.max(1.5, (duration - fixed) / Math.max(1, segmentCount)));
  const realDuration = Math.round(estimateDuration(segmentCount, spp));

  const chosen = ranked.slice(0, count);
  // Durante la fiesta el video dice "Va ganando: X"; al final, el ganador oficial.
  const leader = state.board[0]?.eligible ? state.board[0].name : null;
  const winner = ended ? (state.board.find((b) => b.guestId === state.event.winner_guest_id)?.name ?? leader) : leader;

  /** La canción elegida en este momento o, si no, la guardada para todos los videos. */
  async function songFile(): Promise<File | null> {
    if (music) return music;
    if (!state.songUrl) return null;
    setProgress({ f: 0, label: "Descargando la canción…" });
    const res = await fetch(state.songUrl);
    if (!res.ok) throw new Error("No se pudo descargar la canción guardada");
    const blob = await res.blob();
    return new File([blob], state.event.song_name ?? "cancion.mp3", { type: blob.type || "audio/mpeg" });
  }

  async function saveSong(file: File) {
    setSongBusy("Subiendo canción…");
    try {
      const n = file.name.toLowerCase();
      const contentType = n.endsWith(".mp3")
        ? "audio/mpeg"
        : n.endsWith(".m4a") || n.endsWith(".mp4")
          ? "audio/mp4"
          : n.endsWith(".aac")
            ? "audio/aac"
            : file.type || "audio/mpeg";
      const { path, token } = await api<{ path: string; token: string }>("/api/admin/song", {
        method: "POST",
        json: { action: "upload-url", contentType },
      });
      const { error } = await browserDb()
        .storage.from("media")
        .uploadToSignedUrl(path, token, await file.arrayBuffer(), { contentType, upsert: false });
      if (error) throw new Error(error.message);
      await api("/api/admin/song", { method: "POST", json: { action: "set", path, name: file.name } });
      setMusic(null);
      onDone();
    } catch (e) {
      alert((e as Error).message);
    }
    setSongBusy("");
  }

  async function upload(): Promise<string> {
    if (!result) throw new Error("Primero genera el video");
    const mb = (result.blob.size / 1024 / 1024).toFixed(0);
    setProgress({ f: 0, label: `Subiendo video (${mb} MB)…` });
    const contentType = result.mime.split(";")[0];
    // Vercel Blob: sin el límite de 50 MB; se sube por partes y reintenta solo.
    const blob = await blobUpload(`videos/boda.${result.ext}`, new Blob([await result.blob.arrayBuffer()], { type: contentType }), {
      access: "public",
      handleUploadUrl: "/api/admin/blob-upload",
      contentType,
      multipart: true,
      onUploadProgress: ({ percentage }) => setProgress({ f: percentage / 100, label: `Subiendo video (${mb} MB)… ${Math.round(percentage)} %` }),
    });
    return blob.url;
  }

  /** Abre el menú de compartir del celular: "Guardar video" (Fotos), Instagram, WhatsApp… */
  async function shareVideo() {
    if (!result) return;
    const type = result.mime.split(";")[0];
    const file = new File([await result.blob.arrayBuffer()], `video-boda-laura-sebas.${result.ext}`, { type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "Nuestra boda" });
      } catch {
        /* el usuario cerró el menú */
      }
    } else {
      const a = document.createElement("a");
      a.href = result.url;
      a.download = file.name;
      a.click();
    }
  }

  async function showOnProjector() {
    setBusy(true);
    setError("");
    try {
      const path = await upload();
      await api("/api/admin/video", { method: "POST", json: { action: "live", path } });
      setProgress(null);
      onDone();
      alert("¡Listo! El proyector lo reproducirá en unos segundos.");
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
    } finally {
      setBusy(false);
    }
  }

  async function liveControl(action: "replay" | "stop") {
    await api("/api/admin/video", { method: "POST", json: { action } }).catch((e) => alert(e.message));
    onDone();
  }

  async function generate() {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const out = await renderVideo({
        // cuenta regresiva: del puesto N al #1
        photos: [...chosen].reverse().map((p) => ({ url: p.url!, photographer: p.photographer, score: p.score, rank: p.rank! })),
        format,
        title: state.event.couple_names,
        subtitle: formatDate(state.event.event_date),
        winnerName: winner,
        mode: ended ? "final" : "live",
        music: useSong ? await songFile() : null,
        secondsPerPhoto: spp,
        messages: usedMessages.map((m) => ({ name: m.name, body: m.body })),
        canvas: canvasRef.current ?? undefined,
        onProgress: (f, label) => setProgress({ f, label }),
      });
      setResult({ ...out, url: URL.createObjectURL(out.blob) });
      setProgress(null);
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!result) return;
    setBusy(true);
    setError("");
    try {
      const path = await upload();
      await api("/api/admin/video", { method: "POST", json: { action: "publish", path, photoIds: chosen.map((p) => p.id) } });
      setProgress(null);
      onDone();
      alert("¡Video publicado! Los invitados ya lo pueden ver y descargar.");
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
    } finally {
      setBusy(false);
    }
  }

  if (!max) return <p className="text-muted">Aún no hay fotos calificadas para hacer el video.</p>;

  return (
    <div className="flex flex-col gap-5">
      <div className="card p-5 grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Cantidad de fotos: {count}</span>
          <input type="range" min={1} max={max} value={count} onChange={(e) => setCount(+e.target.value)} disabled={busy} />
          <span className="text-muted text-xs">Las {count} mejores calificadas (de {ranked.length})</span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">
            Duración del video: {Math.floor(duration / 60)}:{String(duration % 60).padStart(2, "0")} min
          </span>
          <input
            type="range"
            min={20}
            max={240}
            step={5}
            value={duration}
            onChange={(e) => setDuration(+e.target.value)}
            disabled={busy}
          />
          <span className="text-muted text-xs">
            Cada foto: {spp.toFixed(1)} s en pantalla
            {realDuration !== duration && ` · duración real ${realDuration} s (mín. 1.5 s / máx. 20 s por foto)`}
          </span>
        </label>
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">Formato</span>
          <div className="flex gap-2">
            {(["16:9", "9:16"] as const).map((f) => (
              <button
                key={f}
                className={`btn py-2 flex-1 ${format === f ? "btn-gold" : "btn-outline"}`}
                onClick={() => setFormat(f)}
                disabled={busy}
              >
                {f === "16:9" ? "🖥️ Horizontal 16:9" : "📱 Vertical 9:16"}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={withMessages} onChange={(e) => setWithMessages(e.target.checked)} disabled={busy} />
          <span>
            Intercalar dedicatorias destacadas ({featured.length})
            {!featured.length && <span className="text-muted"> — destácalas con ⭐ en la pestaña Dedicatorias</span>}
          </span>
        </label>
        <div className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="font-semibold">🎵 Canción de los videos</span>
          {state.event.song_name ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span>
                Guardada: <b>{state.event.song_name}</b>
              </span>
              {state.songUrl && <audio src={state.songUrl} controls className="h-8 max-w-[260px]" />}
            </div>
          ) : (
            <span className="text-muted text-xs">Aún no hay canción guardada.</span>
          )}
          <label className="text-xs underline text-gold-dark cursor-pointer self-start">
            {songBusy || (state.event.song_name ? "Cambiar canción guardada (MP3/M4A)" : "Subir canción para todos los videos (MP3/M4A)")}
            <input
              type="file"
              accept="audio/*,.mp3,.m4a"
              className="hidden"
              disabled={busy || !!songBusy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void saveSong(f);
                e.target.value = "";
              }}
            />
          </label>
          <span className="text-muted text-xs">Se repite si es más corta y se desvanece al final. Se guarda una vez y la usan todos los videos.</span>
          <label className="flex items-center gap-2 text-xs mt-1">
            <input type="checkbox" checked={useSong} onChange={(e) => setUseSong(e.target.checked)} disabled={busy} />
            Usar la canción guardada (desmárcalo para un video sin música y poner la canción aparte, p. ej. desde Apple Music)
          </label>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <button className="btn btn-gold" onClick={generate} disabled={busy}>
          🎬 Generar video
        </button>
        {result && (
          <>
            <button className="btn btn-gold" onClick={showOnProjector} disabled={busy}>
              📽️ Mostrar en el proyector ahora
            </button>
            <button
              className="btn btn-outline"
              onClick={publish}
              disabled={busy || !ended}
              title={ended ? "" : "Disponible después de “Terminar evento”"}
            >
              🚀 Publicar como video final
            </button>
            <button className="btn btn-outline" onClick={shareVideo}>
              📲 Guardar / compartir
            </button>
            <a className="btn btn-outline" href={result.url} download={`video-boda.${result.ext}`}>
              ⬇️ Descargar
            </a>
          </>
        )}
      </div>
      <p className="text-xs text-muted">
        {ended
          ? "El evento terminó: el video muestra al ganador oficial. “Publicar como video final” lo deja en los resultados para todos."
          : "Durante la fiesta el video dice “Va ganando…” y solo se ve en el proyector; no revela fotos a los invitados en sus celulares. El video final se publica después de “Terminar evento”."}{" "}
        El video se graba en tiempo real en este navegador (usa Chrome en computadora y no cambies de pestaña mientras se graba).
      </p>

      {progress && (
        <div>
          <p className="text-sm text-gold-dark">{progress.label}</p>
          <div className="h-2 bg-cream rounded-full overflow-hidden mt-1">
            <div className="h-full bg-gold transition-all" style={{ width: `${Math.round(progress.f * 100)}%` }} />
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      <canvas
        ref={canvasRef}
        className={`rounded-xl bg-black mx-auto ${busy && !result ? "" : "hidden"} ${format === "16:9" ? "w-full" : "h-[70vh]"}`}
      />
      {result && (
        <video src={result.url} controls playsInline className={`rounded-xl bg-black mx-auto ${format === "16:9" ? "w-full" : "h-[70vh]"}`} />
      )}

      {state.liveVideoUrl && (
        <div className="card p-4">
          <p className="font-semibold text-sm mb-2">📽️ Último video enviado al proyector</p>
          <video src={state.liveVideoUrl} controls playsInline className="rounded-xl bg-black w-full max-h-[40vh]" />
          <div className="flex gap-3 mt-2">
            <button className="btn btn-outline py-1.5 text-sm" onClick={() => liveControl("replay")}>
              🔁 Repetir en el proyector
            </button>
            <button className="btn btn-outline py-1.5 text-sm" onClick={() => liveControl("stop")}>
              ⏹️ Quitar del proyector
            </button>
          </div>
        </div>
      )}

      {state.videoUrl && !result && (
        <div>
          <p className="font-semibold text-sm mb-2">Video final publicado:</p>
          <video src={state.videoUrl} controls playsInline className="rounded-xl bg-black w-full max-h-[60vh]" />
        </div>
      )}
    </div>
  );
}
