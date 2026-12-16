// Hjälpfunktionen för apparna i TypeScript (CRM, foodtruck, indikatorer, omvärld, bidrag): läs identiteten ur
// konto:s signerade rubriker. Kopiera filen till appen; bara node:crypto. Körs på servern (Node), aldrig i webbläsaren.
// Specen: specs/a1-konto.md, "Rubrikerna till appen". Samma regler som konto_klient.py, och båda prövas mot
// klient/testvektorer.json.
//
//   import { identitet } from "@/lib/konto-klient";
//   const anv = identitet((n) => req.headers.get(n), req.method, new URL(req.url).pathname, "crm", process.env.KONTO_APPNYCKEL!);
//   if (!anv) return new Response(null, { status: 401 });
//
// - `rubrik(namn)` ger rubrikens värde eller null. Bara namnen med bindestreck läses, aldrig varianter med understreck.
// - `raVag` är vägen som den kom på nätet, utan avkodning. I Next.js: `new URL(req.url).pathname` behåller %-kodningen;
//   `req.nextUrl.pathname` och sidans params gör det inte. En frågesträng tas bort här. En avkodad väg ger fel signatur
//   för vägar med %-kodning, och anropet blir anonymt (test 10b).
// - Svaret är null (anonym) eller id, email, name, role, org (tal eller null) och typ, avkodade till text. Allt som inte
//   ser ut som det konto skickar ger null, aldrig ett undantag: tid och org bara som ASCII-siffror, och ogiltig
//   %-kodning ger null. Samma svar som Python-versionen i varje vektor (granskningen av A1c1, M1).
// - Tiden får skilja högst 60 sekunder. Jämförelsen görs i konstant tid (timingSafeEqual, efter längdkontrollen).
// - Signaturen skyddar inte kroppen, frågesträngen eller värden. Den binder app, metod och väg i 60 s. Den som ser
//   rubrikerna från ett anrop kan inom 60 s skicka dem igen mot samma metod och väg, med en annan kropp eller `?id=`.
//   Logga därför aldrig X-Konto-Sig (eller rubrikerna alls), och lita inte på signaturen för det den inte täcker.

import { createHmac, timingSafeEqual } from "node:crypto";

export type Identitet = {
  id: string;
  email: string;
  name: string;
  role: string;
  org: number | null;
  typ: "kommun" | "extern" | "tjanst";
};

const VERSION = "v1";
const RUBRIKER = ["X-User-Id", "X-User-Email", "X-User-Name", "X-User-Role", "X-User-Org", "X-User-Typ", "X-Konto-Tid"];
const MARGINAL = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function identitet(
  rubrik: (namn: string) => string | null | undefined,
  metod: string,
  raVag: string,
  app: string,
  nyckel: string,
  nu: number = Date.now() / 1000,
): Identitet | null {
  if (!/^[0-9a-f]{64}$/.test(nyckel ?? "")) throw new Error("KONTO_APPNYCKEL ska vara 64 hextecken");
  const v = RUBRIKER.map((n) => rubrik(n) ?? "");
  const sig = rubrik("X-Konto-Sig") ?? "";
  if (!sig || !UUID.test(v[0]) || !["kommun", "extern", "tjanst"].includes(v[5])) return null;
  if (!/^[0-9]{1,12}$/.test(v[6]) || Math.abs(nu - Number(v[6])) > MARGINAL) return null;
  const vag = raVag.split("?")[0];
  const meddelande = [VERSION, app, metod.toUpperCase(), vag, ...v].join("\n");
  const vantad = createHmac("sha256", Buffer.from(nyckel, "hex")).update(meddelande, "utf8").digest("base64url");
  const a = Buffer.from(vantad, "latin1");
  // Buffer.from(…, "latin1") behåller bara den låga byten av ett tecken över 0xFF. Python ger då None, så här också
  // (andra granskningen av A1c1, Skriv upp 1).
  if (/[^\x00-\xff]/.test(sig)) return null;
  const b = Buffer.from(sig, "latin1");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (v[4] !== "" && !/^[0-9]{1,9}$/.test(v[4])) return null;
  try {
    return {
      id: v[0],
      email: decodeURIComponent(v[1]),
      name: decodeURIComponent(v[2]),
      role: decodeURIComponent(v[3]),
      org: v[4] === "" ? null : Number(v[4]),
      typ: v[5] as Identitet["typ"],
    };
  } catch {
    return null;
  }
}
