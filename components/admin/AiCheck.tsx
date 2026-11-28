"use client";

import { useState } from "react";
import { api } from "@/lib/api";

type One = { name: string; model: string; ok: boolean; ms: number; error?: string; result?: { score: number; people_present: string[] } };

/** Prueba real de Claude y Gemini con la foto más reciente (no guarda nada). */
export function AiCheck() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<One[] | null>(null);
  const [err, setErr] = useState("");
  return (
    <div className="mt-3">
      <button
        className="btn btn-outline py-1.5 text-sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr("");
          setRes(null);
          try {
            const r = await api<{ claude: One; gemini: One }>("/api/admin/ai-check");
            setRes([r.claude, r.gemini]);
          } catch (e) {
            setErr((e as Error).message);
          }
          setBusy(false);
        }}
      >
        {busy ? "Probando…" : "🧪 Probar IA"}
      </button>
      {err && <p className="text-xs text-red-700 mt-2">{err}</p>}
      {res && (
        <ul className="text-xs mt-2 flex flex-col gap-1">
          {res.map((o) => (
            <li key={o.name}>
              {o.ok ? "✅" : "❌"} <b>{o.name === "claude" ? "Claude" : "Gemini (respaldo)"}</b> · {o.model} ·{" "}
              {o.ok ? `${o.result?.score}★ en ${(o.ms / 1000).toFixed(1)} s` : <span className="text-red-700 break-words">{o.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
