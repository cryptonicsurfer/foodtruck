/**
 * Minimal SMTP-klient, här för bokningsbekräftelsen (C2, konto specs/c2-foodtruck.md). Kopierad oförändrad i sak från
 * skillen auth-epostkod (referens/smtp.ts), som kommer från Business Falkenbergs CRM (crm-mistral-flow
 * server/login-code/smtp.ts), granskad där. Inget npm-beroende: node:net + node:tls.
 * Port 587 med STARTTLS är det enda läget. Erbjuder servern inte STARTTLS avbryts sändningen innan
 * AUTH, så lösenordet aldrig går i klartext. Certifikatet verifieras (Nodes standard).
 */
import net from "node:net";
import tls from "node:tls";
import { randomBytes } from "node:crypto";

// Appens publika värdnamn, t.ex. "foodtruck.businessfalkenberg.se". Läses vid varje utskick (samma namn som konto).
const ehloName = () => process.env.SMTP_EHLO || "localhost";

export type SmtpConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  timeoutMs?: number;
};

/** En fil som skickas med (t.ex. en .ics). `contentType` utan charset, t.ex. "text/calendar; method=PUBLISH". */
export type MailAttachment = { filename: string; contentType: string; content: string };

/** `html` är valfri; finns den skickas multipart/alternative med `text` som reserv.
 *  Bilagor läggs i en yttre multipart/mixed. */
export type MailMessage = { to: string; subject: string; text: string; html?: string; replyTo?: string; attachments?: MailAttachment[] };

/** Namnet mottagaren ser som avsändare. Sätts här, inte i SMTP_FROM: värdet där delas med konto och hade ett annat
 *  apps namn (klickproven av C2, fynd a). Bara adressen tas ur SMTP_FROM. */
export const AVSANDARNAMN = "Business Falkenberg Foodtruck";

export function smtpConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD || !SMTP_FROM) return null;
  const adress = bareAddress(SMTP_FROM);
  if (!/^[^\s@<>"]+@[^\s@<>"]+$/.test(adress)) return null;
  return { host: SMTP_HOST, port: Number(SMTP_PORT || 587), user: SMTP_USER, password: SMTP_PASSWORD, from: `${AVSANDARNAMN} <${adress}>` };
}

/** Adressen utan visningsnamn: "CRM <a@b.se>" → "a@b.se". */
function bareAddress(addr: string): string {
  const m = addr.match(/<([^>]+)>/);
  return (m ? m[1] : addr).trim();
}

/** Inga CR/LF i något som hamnar i ett huvud eller ett SMTP-kommando (header injection). */
function assertSingleLine(value: string, what: string): void {
  if (/[\r\n]/.test(value)) throw new Error(`SMTP: ogiltigt tecken i ${what}`);
}

function encodeHeaderWord(value: string): string {
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

const base64Body = (content: string): string =>
  Buffer.from(content.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{1,76}/g, "$&\r\n");

/** Bygger hela meddelandet (huvuden + base64-delar, CRLF), redo för DATA. */
export function buildMessage(from: string, msg: MailMessage, now: Date = new Date()): string {
  for (const [v, w] of [[from, "from"], [msg.to, "to"], [msg.subject, "subject"]] as const) assertSingleLine(v, w);
  if (msg.replyTo !== undefined) assertSingleLine(msg.replyTo, "replyTo");
  const domain = bareAddress(from).split("@")[1] || "localhost";
  const headers = [
    `From: ${from}`,
    `To: ${msg.to}`,
    ...(msg.replyTo ? [`Reply-To: ${msg.replyTo}`] : []),
    `Subject: ${encodeHeaderWord(msg.subject)}`,
    `Date: ${now.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomBytes(16).toString("hex")}@${domain}>`,
    "MIME-Version: 1.0",
  ];
  const part = (type: string, content: string, extra: string[] = []) =>
    [`Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: base64", ...extra, "", base64Body(content)].join("\r\n");
  // Gränsen är slumpad; base64 innehåller aldrig "=_", så den kan inte förekomma i delarna.
  const multipart = (subtype: string, parts: string[]) => {
    const boundary = `=_kod_${randomBytes(12).toString("hex")}`;
    return [
      `Content-Type: multipart/${subtype}; boundary="${boundary}"`,
      "",
      ...parts.flatMap((p) => [`--${boundary}`, p]),
      `--${boundary}--`,
      "",
    ].join("\r\n");
  };

  const body =
    msg.html === undefined
      ? part("text/plain", msg.text)
      : multipart("alternative", [part("text/plain", msg.text), part("text/html", msg.html)]);
  if (!msg.attachments?.length) return [...headers, body].join("\r\n");

  const files = msg.attachments.map((a) => {
    assertSingleLine(a.filename, "filnamn");
    assertSingleLine(a.contentType, "content-type");
    const name = a.filename.replace(/["\\]/g, "");
    return part(a.contentType, a.content, [`Content-Disposition: attachment; filename="${name}"`]);
  });
  return [...headers, multipart("mixed", [body, ...files])].join("\r\n");
}

/** Läser SMTP-svar rad för rad; ett svar är klart när raden har mellanslag efter koden. */
class Reader {
  private buf = "";
  private waiters: Array<(line: string) => void> = [];
  private lines: string[] = [];
  private failed: Error | null = null;
  private failWaiters: Array<(e: Error) => void> = [];

  attach(sock: net.Socket | tls.TLSSocket): void {
    this.buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (chunk: string) => {
      this.buf += chunk;
      let i: number;
      while ((i = this.buf.indexOf("\r\n")) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 2);
        const w = this.waiters.shift();
        if (w) w(line);
        else this.lines.push(line);
      }
    });
    const fail = (e: Error) => {
      this.failed = e;
      for (const f of this.failWaiters.splice(0)) f(e);
    };
    sock.on("error", fail);
    sock.on("close", () => fail(new Error("SMTP: anslutningen stängdes")));
  }

  /** Rader som kommit men inte lästs. Efter 220 på STARTTLS ska det vara 0 (L2, #50). */
  pendingLines(): number {
    return this.lines.length + (this.buf.length > 0 ? 1 : 0);
  }

  private nextLine(): Promise<string> {
    const queued = this.lines.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      this.waiters.push(resolve);
      this.failWaiters.push(reject);
    });
  }

  async response(): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    for (;;) {
      const line = await this.nextLine();
      lines.push(line);
      if (line.length < 4 || line[3] !== "-") return { code: Number(line.slice(0, 3)), lines };
    }
  }
}

export async function sendMail(cfg: SmtpConfig, msg: MailMessage): Promise<void> {
  assertSingleLine(msg.to, "to");
  const timeoutMs = cfg.timeoutMs ?? 15_000;
  const reader = new Reader();
  let sock: net.Socket | tls.TLSSocket = net.connect({ host: cfg.host, port: cfg.port });
  sock.setTimeout(timeoutMs, () => sock.destroy(new Error("SMTP: timeout")));
  reader.attach(sock);

  const expect = async (want: number, step: string) => {
    const r = await reader.response();
    // Svarstexten kan innehålla adresser; logga bara steget och koden.
    if (r.code !== want) throw new Error(`SMTP: ${step} gav ${r.code}`);
    return r;
  };
  const cmd = (line: string) => {
    sock.write(`${line}\r\n`);
  };

  try {
    await expect(220, "hälsning");
    cmd(`EHLO ${ehloName()}`);
    const ehlo = await expect(250, "EHLO");
    if (!ehlo.lines.some((l) => /^250[ -]STARTTLS\b/i.test(l))) {
      throw new Error("SMTP: servern erbjuder inte STARTTLS, avbryter före AUTH");
    }
    cmd("STARTTLS");
    await expect(220, "STARTTLS");
    // L2 (granskningen av #50): svar som en MITM skjutit in i klartext efter 220 får inte följa
    // med in i TLS-sessionen och besvara kommandon där (samma klass som CVE-2011-0411).
    if (reader.pendingLines() > 0) throw new Error("SMTP: oväntad data efter STARTTLS, avbryter");

    const plain = sock;
    plain.removeAllListeners("data");
    plain.removeAllListeners("error");
    plain.removeAllListeners("close");
    plain.setTimeout(0);
    sock = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const t = tls.connect({ socket: plain as net.Socket, servername: cfg.host }, () => {
        clearTimeout(handshake);
        resolve(t);
      });
      // L2: en server som hänger mitt i handskakningen får inte låsa inloggningen.
      const handshake = setTimeout(() => {
        t.destroy();
        reject(new Error("SMTP: timeout i TLS-handskakningen"));
      }, timeoutMs);
      t.once("error", (e) => {
        clearTimeout(handshake);
        reject(e);
      });
    });
    sock.setTimeout(timeoutMs, () => sock.destroy(new Error("SMTP: timeout")));
    reader.attach(sock);

    cmd(`EHLO ${ehloName()}`);
    await expect(250, "EHLO efter TLS");
    cmd(`AUTH PLAIN ${Buffer.from(`\0${cfg.user}\0${cfg.password}`, "utf8").toString("base64")}`);
    await expect(235, "AUTH");
    cmd(`MAIL FROM:<${bareAddress(cfg.from)}>`);
    await expect(250, "MAIL FROM");
    cmd(`RCPT TO:<${bareAddress(msg.to)}>`);
    const rcpt = await reader.response();
    if (rcpt.code !== 250 && rcpt.code !== 251) throw new Error(`SMTP: RCPT TO gav ${rcpt.code}`);
    cmd("DATA");
    await expect(354, "DATA");
    // Punktstoppning: en rad som börjar med "." får en extra punkt.
    const data = buildMessage(cfg.from, msg).replace(/(^|\r\n)\./g, "$1..");
    sock.write(`${data}\r\n.\r\n`);
    await expect(250, "meddelandet");
    cmd("QUIT");
  } finally {
    sock.end();
  }
}
