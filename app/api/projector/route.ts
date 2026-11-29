import { connection } from "next/server";
import { getEvent } from "@/lib/data";
import { mediaUrls } from "@/lib/media";
import { ok } from "@/lib/http";

/** Lo que el proyector debe reproducir durante la fiesta (video en vivo). */
export async function GET() {
  await connection();
  const event = await getEvent();
  if (!event.live_video_path || !event.live_video_at) return ok({ liveVideo: null });
  const url = (await mediaUrls([event.live_video_path])).get(event.live_video_path) ?? null;
  return ok({ liveVideo: url ? { url, at: event.live_video_at } : null });
}
