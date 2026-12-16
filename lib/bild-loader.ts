// Loadern för next/image (next.config.ts, images.loaderFile). Bilder under /assets/ omvandlas av data-api, inte av
// /_next/image: loadern lägger bara till bredden. Allt annat (appens egna filer i public/) lämnas som det är.
// Appens server hämtar alltså aldrig bilder genom Caddy (C2, konto specs/c2-foodtruck.md, "Bilderna").
export default function bildLoader({ src, width }: { src: string; width: number; quality?: number }): string {
  if (!src.startsWith("/assets/")) return src
  const [vag, fraga = ""] = src.split("?", 2)
  const q = new URLSearchParams(fraga)
  q.set("width", String(width))
  return `${vag}?${q.toString()}`
}
