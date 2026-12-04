// Envoie les alertes en attente (table notifications), regroupées par destinataire.
// Appelée toutes les 5 minutes par pg_cron. Envoi via Resend (offre gratuite : 3 000 e-mails/mois).
// Secrets à définir dans Supabase > Edge Functions > Secrets :
//   RESEND_API_KEY  clé API Resend
//   EMAIL_FROM      ex. « Macker Prod <contact@mackerprod.com> » (domaine vérifié chez Resend)
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const sb = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

type Notif = { id: string; destinataire: string; sujet: string; texte: string; lien: string | null };

function email(notifs: Notif[]) {
  const sujet = notifs.length === 1 ? notifs[0].sujet : `${notifs.length} nouveautés sur votre espace Macker Prod`;
  const sans = 'font-family:Helvetica,Arial,sans-serif';
  const items = notifs.map((n, i) => `
        <tr><td style="padding:${i ? '22px' : '6px'} 36px 22px;${i ? 'border-top:1px solid #ece8e3;' : ''}">
          <div style="${sans};font-size:11px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;color:#941e28">${esc(n.sujet)}</div>
          <div style="${sans};font-size:15px;line-height:1.6;color:#4a4d55;margin-top:8px">${esc(n.texte)}</div>
        </td></tr>`).join('');
  // Un seul bouton : le lien de la dernière nouveauté (toutes mènent à l'espace client).
  const lien = [...notifs].reverse().find((n) => n.lien)?.lien;
  const bouton = lien ? `
        <tr><td align="center" style="padding:10px 36px 34px">
          <a href="${esc(lien)}" style="display:inline-block;background:#941e28;color:#ffffff;${sans};font-size:13px;font-weight:bold;letter-spacing:2px;text-transform:uppercase;text-decoration:none;padding:16px 34px;border-radius:3px">Ouvrir mon espace</a>
        </td></tr>` : '';
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f0ec">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f0ec"><tr><td align="center" style="padding:32px 16px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:6px;overflow:hidden">
      <tr><td align="center" style="background:#1d2026;padding:28px 24px">
        <img src="https://www.mackerprod.fr/img/logo-mackerprod.png" width="150" alt="Macker Prod" style="display:block;width:150px;max-width:150px;height:auto;border:0">
      </td></tr>
      <tr><td style="padding:34px 36px 14px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.25;color:#1d2026">Du nouveau sur votre projet</td></tr>
      ${items}
      ${bouton}
      <tr><td style="border-top:1px solid #ece8e3;padding:22px 36px;${sans};font-size:12px;line-height:1.6;color:#8a8d94">
        <strong style="color:#1d2026">Macker Prod</strong> · Réponse sous 24 h ouvrées<br>
        07 49 43 73 69 · <a href="mailto:contact@mackerprod.com" style="color:#941e28;text-decoration:none">contact@mackerprod.com</a> · <a href="https://www.mackerprod.fr" style="color:#941e28;text-decoration:none">mackerprod.fr</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
  const text = notifs.map((n) => `${n.sujet}\n${n.texte}${n.lien ? `\n${n.lien}` : ''}`).join('\n\n');
  return { sujet, html, text };
}

Deno.serve(async (req) => {
  // Seul pg_cron connaît ce secret (rangé dans le coffre-fort Supabase).
  const { data: secret } = await sb.rpc('secret_notifications');
  if (!secret || req.headers.get('x-cron-secret') !== secret) {
    return new Response('Non autorisé', { status: 401 });
  }

  await sb.rpc('rappels_24h');

  const cle = Deno.env.get('RESEND_API_KEY');
  if (!cle) return Response.json({ envoye: 0, info: 'RESEND_API_KEY manquante : alertes gardées en attente' });
  const from = Deno.env.get('EMAIL_FROM') ?? 'Macker Prod <onboarding@resend.dev>';

  const { data: attente, error } = await sb.from('notifications')
    .select('id, destinataire, sujet, texte, lien')
    .is('envoye_le', null).is('erreur', null)
    .order('created_at').limit(200);
  if (error) return Response.json({ erreur: error.message }, { status: 500 });

  const parDest = new Map<string, Notif[]>();
  for (const n of attente ?? []) parDest.set(n.destinataire, [...(parDest.get(n.destinataire) ?? []), n]);

  let envoye = 0;
  for (const [dest, notifs] of parDest) {
    const { sujet, html, text } = email(notifs);
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [dest], subject: sujet, html, text, reply_to: 'contact@mackerprod.com' }),
    });
    const ids = notifs.map((n) => n.id);
    if (r.ok) {
      await sb.from('notifications').update({ envoye_le: new Date().toISOString() }).in('id', ids);
      envoye++;
    } else {
      await sb.from('notifications').update({ erreur: `${r.status} ${(await r.text()).slice(0, 300)}` }).in('id', ids);
    }
  }
  return Response.json({ envoye });
});
