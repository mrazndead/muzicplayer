// Proxies ccMixter (Creative Commons music) search; their API sends no CORS headers.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface CcFile { download_url?: string; file_format_info?: { "media-type"?: string; ps?: string; "default-ext"?: string } }
interface CcUpload { upload_id: number; upload_name: string; user_name: string; user_real_name?: string; file_page_url?: string; upload_num_scores?: number; upload_extra?: { usertags?: string }; files?: CcFile[] }

function secs(ps?: string): number {
  if (!ps) return 0;
  return ps.split(":").map(Number).reduce((a, n) => a * 60 + (n || 0), 0);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const { query, limit = 12 } = await req.json();
    const q = String(query ?? "").slice(0, 120).trim();
    if (!q) return Response.json({ data: [] }, { headers: cors });
    const url = `https://ccmixter.org/api/query?f=json&search=${encodeURIComponent(q)}&search_type=any&sort=rank&limit=${Math.min(30, Number(limit) || 12)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!res.ok) return Response.json({ data: [] }, { headers: cors });
    const items = (await res.json()) as CcUpload[];
    const data = items.flatMap((u) => {
      const f = (u.files ?? []).find((x) => x.file_format_info?.["media-type"] === "audio" && x.file_format_info?.["default-ext"] === "mp3" && x.download_url);
      if (!f) return [];
      const artist = u.user_real_name || u.user_name;
      return [{
        id: `cc-${u.upload_id}`,
        title: u.upload_name,
        user: { name: artist, id: `cc-${u.user_name}` },
        duration: secs(f.file_format_info?.ps),
        genre: (u.upload_extra?.usertags ?? "").split(",")[0] || "ccMixter",
        play_count: u.upload_num_scores ?? 0,
        permalink: u.file_page_url,
        streamUrl: f.download_url,
        source: "ccmixter",
      }];
    });
    return Response.json({ data }, { headers: cors });
  } catch {
    return Response.json({ data: [] }, { headers: cors });
  }
});
