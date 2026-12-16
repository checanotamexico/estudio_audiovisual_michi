import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSignedR2Url } from "@/lib/r2";
export const dynamic = "force-dynamic";


export default async function PersonajesPage() {
  const supabase = await createSupabaseServerClient();

  const { data: characters } = await supabase
    .from("characters")
    .select(`
      *,
      character_initial_approvals (area, approved_by, approved_at)
    `)
    .order("code", { ascending: true });

  // Resolvemos URLs firmadas de Cloudflare R2 en el servidor
  const charactersWithUrls = await Promise.all(
    (characters ?? []).map(async (char) => ({
      ...char,
      signedImageUrl: char.master_image_r2_key
        ? await getSignedR2Url(char.master_image_r2_key)
        : null,
    }))
  );

  return (
    <main className="p-6 max-w-7xl mx-auto space-y-6">
      <header className="flex justify-between items-center border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold">Elenco Oficial — El Michinoticiero</h1>
          <p className="text-sm text-muted-foreground">
            Gestión de activos maestros (R2), voces fijas (ElevenLabs) y gobernanza DOC-06.
          </p>
        </div>
        <span className="text-xs bg-amber-100 text-amber-900 px-3 py-1 rounded-full font-medium">
          Requiere 4/4 aprobaciones para producción diaria
        </span>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {charactersWithUrls.map((character) => (
          <article key={character.id} className="overflow-hidden rounded-lg border bg-card">
            {character.signedImageUrl ? (
              <img
                src={character.signedImageUrl}
                alt={character.code ?? "Personaje"}
                className="aspect-square w-full object-cover"
              />
            ) : (
              <div className="flex aspect-square items-center justify-center bg-muted text-sm text-muted-foreground">
                Sin imagen
              </div>
            )}
            <div className="p-4">
              <h2 className="font-semibold">{character.code ?? "Personaje"}</h2>
            </div>
          </article>
        ))}
      </div>
    </main>
  );
}

