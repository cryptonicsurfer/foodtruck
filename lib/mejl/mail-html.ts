/**
 * HTML-delen av bokningsbekräftelsen (C2, konto specs/c2-foodtruck.md). Mönstret kommer från kodmejlet i skillen
 * auth-epostkod (referens/mail-html.ts, från Business Falkenbergs CRM): kommunblå #1f4e99, tabellayout och inline-CSS
 * för Outlook, inga bilder (varken externa eller base64) och ingen spårning. Allt som interpoleras escapas.
 * Den enda länken går till platsen i appen, som i det gamla flowet. Logotypen från förr tas inte med.
 */

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

const FONT = "Montserrat, Lato, Arial, sans-serif"
const BLUE = "#1f4e99"

export type BokningsRader = {
  foodtruck: string
  plats: string
  platsUrl: string
  datum: string
  tid: string
  bokningsnummer: string
  beskrivning: string
}

export const STYCKEN = [
  "Tack för din bokning via Falkenberg Foodtruck App!",
  "Din plats är nu reserverad för ovan angivna tid.",
  "Om du behöver göra ändringar i din bokning eller har frågor, vänligen kontakta oss så snart som möjligt eller sköt det själv i appen.",
  "Vi ser fram emot att välkomna dig och din foodtruck till Falkenberg!",
] as const
export const HALSNING = ["Med vänliga hälsningar,", "Business Falkenberg"] as const
/** Sidfoten. Förut "automatiskt genererat … svara inte": no-reply-fraser drar ned mejlet hos Hotmail (t13), och svar
 *  går nu till SVARSADRESS. */
export const SIDFOT = "Business Falkenberg, Falkenbergs kommun"

export function bokningHtml(r: BokningsRader): string {
  const e = escapeHtml
  const rad = (etikett: string, varde: string) => `
        <tr>
          <td class="muted" style="padding:4px 28px 4px 28px;font-family:${FONT};font-size:14px;color:#4a5363;width:140px;vertical-align:top;">${e(etikett)}</td>
          <td class="text" style="padding:4px 28px 4px 0;font-family:${FONT};font-size:15px;color:#1d2433;vertical-align:top;">${varde}</td>
        </tr>`
  const stycke = (t: string) => `
        <tr>
          <td colspan="2" class="text" style="padding:8px 28px 0 28px;font-family:${FONT};font-size:15px;line-height:22px;color:#1d2433;">${e(t)}</td>
        </tr>`
  return `<!DOCTYPE html>
<html lang="sv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Bokningsbekräftelse</title>
<style>
  @media (prefers-color-scheme: dark) {
    .bg { background-color: #14161a !important; }
    .card { background-color: #1f2329 !important; border-color: #2f343b !important; }
    .text { color: #e6e8eb !important; }
    .muted { color: #9aa1aa !important; }
  }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background-color:#f3f5f8;">
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f5f8;">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" class="card" width="520" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:520px;background-color:#ffffff;border:1px solid #dde2ea;border-radius:8px;border-collapse:separate;">
        <tr>
          <td colspan="2" style="background-color:${BLUE};border-radius:8px 8px 0 0;padding:18px 28px;font-family:${FONT};font-size:16px;font-weight:bold;color:#ffffff;letter-spacing:0.3px;">
            Falkenberg Foodtruck App
          </td>
        </tr>
        <tr>
          <td colspan="2" class="text" style="padding:24px 28px 12px 28px;font-family:${FONT};font-size:18px;font-weight:bold;color:#1d2433;">
            Bokningsbekräftelse
          </td>
        </tr>${rad("Foodtruck", e(r.foodtruck))}${rad("Plats", `<a href="${e(r.platsUrl)}" style="color:${BLUE};">${e(r.plats)}</a>`)}${rad("Datum", e(r.datum))}${rad("Tid", e(r.tid))}${rad("Bokningsnummer", e(r.bokningsnummer))}${r.beskrivning ? rad("Om platsen", e(r.beskrivning).replace(/\n/g, "<br>")) : ""}
        <tr><td colspan="2" style="padding:8px 0 0 0;"></td></tr>${STYCKEN.map(stycke).join("")}
        <tr>
          <td colspan="2" class="text" style="padding:16px 28px 28px 28px;font-family:${FONT};font-size:15px;line-height:22px;color:#1d2433;">${HALSNING.map(e).join("<br>")}</td>
        </tr>
      </table>
      <table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:520px;">
        <tr>
          <td class="muted" align="center" style="padding:16px 28px;font-family:${FONT};font-size:12px;color:#7a8291;">
            ${e(SIDFOT)}
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`
}
