import "server-only";
import type { ScoreInput, ScoreResult } from "./prompt";
import { scoreWithClaude } from "./claude";
import { scoreWithGemini } from "./gemini";

export type Provider = "claude" | "gemini";
export interface ScoreOutcome extends ScoreResult {
  provider: Provider;
}

type Scorer = (input: ScoreInput) => Promise<ScoreResult>;

/**
 * Califica primero con Claude. Si Claude falla por cualquier motivo
 * (sin saldo/tokens, límite de uso, caída, rechazo), usa Gemini.
 */
export async function scoreImage(
  input: ScoreInput,
  scorers: { claude: Scorer; gemini: Scorer } = { claude: scoreWithClaude, gemini: scoreWithGemini },
): Promise<ScoreOutcome> {
  // Solo se aceptan nombres que existan en las referencias. Algunos modelos devuelven
  // "Laura (Novia)" o cambian mayúsculas: se normaliza al nombre exacto de la referencia.
  const norm = (n: string) => n.replace(/\s*\(.*\)\s*$/, "").trim().toLocaleLowerCase("es");
  const byNorm = new Map((input.refs ?? []).map((r) => [norm(r.name), r.name]));
  const clean = (r: ScoreResult): ScoreResult => ({
    ...r,
    people_present: [...new Set(r.people_present.map((n) => byNorm.get(norm(n))).filter((n): n is string => !!n))],
  });
  let claudeError: unknown;
  try {
    return { ...clean(await scorers.claude(input)), provider: "claude" };
  } catch (e) {
    claudeError = e;
    console.warn("Claude falló, usando Gemini:", e instanceof Error ? e.message : e);
  }
  try {
    return { ...clean(await scorers.gemini(input)), provider: "gemini" };
  } catch (geminiError) {
    const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
    throw new Error(`Claude: ${msg(claudeError)} | Gemini: ${msg(geminiError)}`);
  }
}
