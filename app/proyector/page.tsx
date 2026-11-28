"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useOrigin } from "@/lib/useOrigin";
import { api, startPolling } from "@/lib/api";
import type { Results } from "@/lib/results";
import type { LeaderboardEntry } from "@/lib/types";
import { Leaderboard } from "@/components/Leaderboard";
import { QR } from "@/components/QR";
import { Stars } from "@/components/Stars";
import {
  MessageTicker,
  useFeaturedMessages,
} from "@/components/FeaturedMessages";

type Live = {
  event: { status: string; coupleNames: string; minPhotos: number };
  board: LeaderboardEntry[];
  totalPhotos: number;
};
type Stage = "live" | "drumroll" | "winner" | "video" | "gallery";
type LiveVideo = { url: string; at: string };

/** Lienzo de diseño (16:9). Se escala para llenar cualquier pantalla: TV, laptop o iPhone. */
const STAGE_W = 1600;
const STAGE_H = 900;
const onResize = (cb: () => void) => {
  window.addEventListener("resize", cb);
  window.addEventListener("orientationchange", cb);
  return () => {
    window.removeEventListener("resize", cb);
    window.removeEventListener("orientationchange", cb);
  };
};
const stageScale = () =>
  Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);

/** Si el proyector se abre poco después de publicar un video en vivo, igual se reproduce. */
const FRESH_MS = 3 * 60_000;

export default function Proyector() {
  const [live, setLive] = useState<Live | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [stage, setStage] = useState<Stage>("live");
  const [slide, setSlide] = useState(0);
  const origin = useOrigin();
  const started = useRef(false);
  const messages = useFeaturedMessages();
  const scale = useSyncExternalStore(onResize, stageScale, () => 1);
  const [liveVideo, setLiveVideo] = useState<LiveVideo | null>(null);
  const [soundOn, setSoundOn] = useState(false);
  const seenAt = useRef<string | null | undefined>(undefined);
  const liveRef = useRef<HTMLVideoElement>(null);

  // Videos en vivo enviados desde el admin durante la fiesta.
  useEffect(
    () =>
      startPolling(() => {
        api<{ liveVideo: LiveVideo | null }>("/api/projector")
          .then(({ liveVideo: v }) => {
            if (!v) {
              setLiveVideo(null); // el admin lo quitó
              if (seenAt.current === undefined) seenAt.current = null;
              return;
            }
            const first = seenAt.current === undefined;
            if (v.at === seenAt.current) return;
            seenAt.current = v.at;
            if (first && Date.now() - Date.parse(v.at) > FRESH_MS) return; // video viejo: no repetir al abrir
            setLiveVideo(v);
          })
          .catch(() => {});
      }, 5000),
    [],
  );

  // Intenta reproducir con sonido; si el navegador no lo permite, sin sonido.
  useEffect(() => {
    const v = liveRef.current;
    if (!v || !liveVideo) return;
    v.muted = !soundOn;
    v.play().catch(() => {
      v.muted = true;
      void v.play().catch(() => {});
    });
  }, [liveVideo, soundOn]);

  useEffect(
    () =>
      startPolling(() => {
        api<Live>("/api/leaderboard")
          .then(async (d) => {
            setLive(d);
            if (d.event.status === "ended") {
              const r = await api<Results>("/api/results");
              setResults(r);
              if (!started.current) {
                started.current = true;
                setStage("drumroll");
                setTimeout(() => setStage("winner"), 6000);
              }
            } else {
              started.current = false;
              setResults(null);
              setStage("live");
            }
          })
          .catch(() => {});
      }, 8000),
    [],
  );

  // Galería en bucle
  useEffect(() => {
    if (stage !== "gallery" || !results?.top.length) return;
    const t = setInterval(
      () => setSlide((s) => (s + 1) % results.top.length),
      5000,
    );
    return () => clearInterval(t);
  }, [stage, results]);

  const next = () => {
    if (stage === "winner") setStage(results?.video ? "video" : "gallery");
    else if (stage === "video") setStage("gallery");
    else if (stage === "gallery") setStage("winner");
  };

  return (
    <main
      className={`fixed inset-0 cursor-pointer select-none overflow-hidden ${stage === "gallery" ? "bg-black" : "bg-ivory"}`}
      onClick={next}
      title="Clic para avanzar"
    >
      {stage === "live" && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setSoundOn(true);
          }}
          className={`fixed top-2 right-2 z-50 rounded-full px-3 py-1 text-xs ${
            soundOn ? "bg-black/5 text-muted/60" : "bg-black/10 text-muted"
          }`}
          title="Activa el sonido si el video lleva la canción incluida"
        >
          {soundOn ? "🔊" : "🔇 Sonido"}
        </button>
      )}

      {stage === "live" && liveVideo && (
        <div
          className="fixed inset-0 z-40 bg-black"
          onClick={(e) => e.stopPropagation()}
        >
          <video
            key={liveVideo.at}
            ref={liveRef}
            src={liveVideo.url}
            autoPlay
            playsInline
            muted={!soundOn}
            className="w-full h-full object-contain"
            onEnded={() => setLiveVideo(null)}
          />
          <button
            onClick={() => setLiveVideo(null)}
            className="absolute top-4 left-4 rounded-full bg-white/15 text-white px-4 py-2 text-sm"
          >
            ✕ Volver al ranking
          </button>
        </div>
      )}

      {stage === "video" && results?.video && (
        <video
          src={results.video.url}
          autoPlay
          controls={false}
          playsInline
          className="fixed inset-0 w-full h-full object-contain bg-black"
          onEnded={() => setStage("gallery")}
        />
      )}

      {stage !== "video" && (
        <div
          className="absolute left-1/2 top-1/2 flex flex-col"
          style={{
            width: STAGE_W,
            height: STAGE_H,
            transform: `translate(-50%, -50%) scale(${scale})`,
          }}
        >
          {stage === "live" && live && (
            <div className="flex-1 grid grid-cols-[1fr_auto] gap-12 p-12">
              <div className="flex flex-col min-h-0">
                <p className="uppercase tracking-[0.4em] text-muted text-xl">
                  Ranking de fotógrafos
                </p>
                <h1 className="title text-7xl font-semibold mb-6">
                  {live.event.coupleNames}
                </h1>
                <div className="overflow-hidden flex-1">
                  <Leaderboard
                    board={live.board.slice(0, messages.length ? 5 : 8)}
                    minPhotos={live.event.minPhotos}
                    big
                  />
                </div>
                {messages.length > 0 && (
                  <div className="card px-10 py-6 mt-6">
                    <MessageTicker messages={messages} big />
                  </div>
                )}
              </div>
              <div className="flex flex-col items-center justify-center text-center gap-4 w-[420px]">
                <div className="card p-6">
                  {origin && <QR url={origin} size={340} />}
                </div>
                <p className="title text-4xl font-semibold">
                  ¡Escanea y participa!
                </p>
                <p className="text-2xl text-muted">
                  {live.totalPhotos} fotos tomadas
                </p>
              </div>
            </div>
          )}

          {stage === "drumroll" && (
            <div className="flex-1 flex flex-col items-center justify-center text-center fade-up">
              <p className="text-9xl shimmer">🥁</p>
              <p className="title text-7xl font-semibold mt-8">
                Y el mejor fotógrafo de la noche es…
              </p>
            </div>
          )}

          {stage === "winner" && results && (
            <div className="flex-1 flex flex-col items-center justify-center text-center fade-up">
              {results.winner ? (
                <>
                  <p className="text-[10rem] leading-none">🏆</p>
                  <p className="title text-[7rem] font-semibold leading-tight mt-4">
                    {results.winner.name}
                  </p>
                  <Stars value={results.winner.average} className="text-7xl" />
                  <p className="text-3xl text-muted mt-4">
                    Promedio {results.winner.average?.toFixed(2)} ★ en{" "}
                    {results.winner.scored} fotos
                    {results.winner.challenges > 0 &&
                      ` · 🎯 ${results.winner.challenges} ${results.winner.challenges === 1 ? "reto" : "retos"} (+${results.winner.bonus.toFixed(2)})`}
                  </p>
                </>
              ) : (
                <p className="title text-6xl">
                  ¡Gracias a todos por sus fotos!
                </p>
              )}
              <p className="text-muted mt-12 text-xl">Clic para continuar</p>
            </div>
          )}

          {stage === "gallery" && results && results.top[slide] && (
            <div className="flex-1 relative bg-black">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={results.top[slide].id}
                src={results.top[slide].url}
                alt=""
                className="w-full h-full object-contain fade-up"
              />
              <div className="absolute bottom-0 inset-x-0 p-8 bg-gradient-to-t from-black/80 to-transparent text-white text-center">
                <p className="title text-5xl">
                  #{results.top[slide].rank} · 📷{" "}
                  {results.top[slide].photographer}
                </p>
                <Stars value={results.top[slide].score} className="text-4xl" />
              </div>
            </div>
          )}

          {!live && (
            <p className="m-auto text-3xl text-muted shimmer">Cargando…</p>
          )}
        </div>
      )}
    </main>
  );
}
