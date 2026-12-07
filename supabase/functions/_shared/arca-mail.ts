// Helpers e-mail ARCA — partagés (porté depuis netlify/functions/_arca-mail.js).
// Envoi par Mailer depuis le 07/12/2026 (voir envoyerParMailer plus bas).

import { arcaEnv } from "./env.ts";

// Échappe une valeur destinée à être interpolée dans du HTML d'email (anti-injection).
export function esc(s: any) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function arcaTitle(num: any) {
  return Number(num) === 9 ? "le Recueil de prières" : ("la revue ARCA n°" + num);
}
export function arcaShort(num: any) {
  return Number(num) === 9 ? "Recueil de prières" : ("ARCA n°" + num);
}

export function wrapHtml(bodyHtml: string) {
  return '<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#23264a">'
    + '<div style="background:#23264a;padding:18px 24px;border-radius:6px 6px 0 0">'
      + '<span style="color:#c8a060;font:bold 20px Georgia;letter-spacing:3px">ARCA</span>'
    + "</div>"
    + '<div style="border:1px solid #e6e2d8;border-top:none;border-radius:0 0 6px 6px;padding:24px;font-size:15px;line-height:1.6">'
      + bodyHtml
    + "</div>"
    + '<div style="text-align:center;color:#999;font:12px Arial;padding:14px 0">Arca Societas SRL · Rue du Lambais 70 · 1390 Grez-Doiceau</div>'
  + "</div>";
}

export function fromEmail() {
  return arcaEnv("ORDER_EMAIL_FROM") || "";
}

// ── Envoi par MAILER (07/12/2026) ─────────────────────────────────────────
// Brevo n'est plus utilisé. Les messages du tunnel partent par la fonction
// envoi-transactionnel de Mailer (projet Taïga, mode « site », organisation
// arca), qui envoie par Amazon SES et voit rebonds et plaintes — comme les
// e-mails d'arca-revue.com. Le corps reste au format Brevo (sender, to,
// replyTo, subject, htmlContent, textContent) ; un message par destinataire.
// Secret : ARCA_MAILER_ENVOI_CLE (= ENVOI_CLE_ARCA_2 côté Mailer).

const URL_ENVOI = arcaEnv("MAILER_ENVOI_URL")
  || "https://lspbpfbkmfakqbtplhhu.supabase.co/functions/v1/envoi-transactionnel";

export const mailerConfigure = () => arcaEnv("MAILER_ENVOI_CLE") !== "";

async function unEnvoi(corps: Record<string, unknown>) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(URL_ENVOI, {
      method: "POST",
      headers: { "content-type": "application/json", "x-envoi-cle": arcaEnv("MAILER_ENVOI_CLE") },
      body: JSON.stringify(corps),
    });
    const texte = await r.text();
    if (r.ok) return { ok: true, status: r.status, detail: texte };
    // 429 : rien n'est parti, on peut réessayer.
    if (r.status === 429 && i < 2) { await new Promise((ok) => setTimeout(ok, 800 * (i + 1))); continue; }
    // Adresse d'expédition hors des domaines d'ARCA : on repart de l'adresse
    // de l'organisation (contact@arca-revue.com) plutôt que de ne rien envoyer.
    if (r.status === 403 && corps.from_email && /hors des domaines/.test(texte)) {
      console.warn("[courrier ARCA] expéditeur refusé, adresse de l'organisation :", corps.from_email);
      const { from_email: _, ...sans } = corps;
      corps = sans;
      continue;
    }
    return { ok: false, status: r.status, detail: texte.slice(0, 300) };
  }
  return { ok: false, status: 429, detail: "relances épuisées" };
}

/**
 * Envoie un message au format Brevo par Mailer. Résultat imitant une Response
 * (ok, status, text()) : les fonctions n'ont eu qu'à remplacer leur fetch.
 * @param genre nature du message, [a-z0-9_] (commande, rappel, annulation…).
 */
export async function envoyerParMailer(payload: any, genre: string) {
  const fin = (ok: boolean, status: number, detail: string) => ({ ok, status, text: async () => detail });
  if (!mailerConfigure()) return fin(false, 503, "ARCA_MAILER_ENVOI_CLE manquante");
  const destinataires = [...new Set((payload?.to || [])
    .map((t: any) => String(typeof t === "string" ? t : t?.email || "").trim().toLowerCase())
    .filter(Boolean))] as string[];
  if (!destinataires.length) return fin(false, 400, "Aucun destinataire");
  const commun: Record<string, unknown> = {
    organization: "arca",
    subject: payload.subject,
    html: payload.htmlContent,
    genre,
    ...(payload.textContent ? { text: payload.textContent } : {}),
    ...(payload.sender?.email ? { from_email: payload.sender.email } : {}),
    ...(payload.sender?.name ? { from_name: payload.sender.name } : {}),
    ...(payload.replyTo?.email ? { reply_to: payload.replyTo.email } : {}),
  };
  const echecs: string[] = [];
  for (const email of destinataires) {
    try {
      const r = await unEnvoi({ ...commun, email });
      if (!r.ok) echecs.push(`${email} : Mailer ${r.status} ${r.detail}`);
    } catch (e) {
      echecs.push(`${email} : ${String((e as Error)?.message || e)}`);
    }
  }
  if (echecs.length) {
    console.error("[courrier ARCA]", genre, echecs.join(" | "));
    return fin(false, 502, echecs.join(" | "));
  }
  return fin(true, 200, `${destinataires.length} envoyé(s)`);
}

// Ancien nom, gardé pour les fonctions qui l'appellent : lève une erreur si
// l'envoi échoue.
export async function sendBrevo(payload: unknown, genre = "arca") {
  const r = await envoyerParMailer(payload, genre);
  if (!r.ok) throw new Error("Envoi " + r.status + ": " + (await r.text()));
  return {};
}
