// ccMixter source (Creative Commons music) via the ccmixter-search backend proxy.
import type { AudiusTrack } from "@/lib/audius";
import { supabase } from "@/integrations/supabase/client";

export async function searchCcMixter(query: string, limit = 12): Promise<AudiusTrack[]> {
  try {
    const { data, error } = await supabase.functions.invoke("ccmixter-search", { body: { query, limit } });
    if (error) return [];
    return (data?.data ?? []) as AudiusTrack[];
  } catch {
    return [];
  }
}
