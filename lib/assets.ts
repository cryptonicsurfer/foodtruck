// Bilder och dokument hämtas från appens egen värd: Caddy skickar /assets/* till data-api, som läser fillagret och gör
// omvandlingen (width, height, fit). Aldrig från en annan värd, och aldrig genom /_next/image (C2, konto
// specs/c2-foodtruck.md, "Bilderna").

/** /assets/<id>, med omvandlingen som frågesträng. */
export function assetUrl(id: string, opts: { width?: number; height?: number; fit?: "cover" | "contain" | "inside" | "outside" } = {}): string {
  const q = new URLSearchParams()
  if (opts.width) q.set("width", String(opts.width))
  if (opts.height) q.set("height", String(opts.height))
  if (opts.fit) q.set("fit", opts.fit)
  const qs = q.toString()
  return `/assets/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`
}

/** Filens id i ett dokument. `file` kommer som ett objekt med `fields=*,file.*`, men som bara id:t när relationen inte
 *  expanderas. Båda formerna ger id:t (sidofyndet `doc.file.id`, b2 "Öppet"). */
export function filId(file: unknown): string | null {
  if (typeof file === "string" && file) return file
  if (file && typeof file === "object" && typeof (file as { id?: unknown }).id === "string") return (file as { id: string }).id
  return null
}

/** Filnamnet att visa, om det finns. */
export function filNamn(file: unknown): string | null {
  if (file && typeof file === "object" && typeof (file as { filename_download?: unknown }).filename_download === "string") {
    return (file as { filename_download: string }).filename_download
  }
  return null
}
