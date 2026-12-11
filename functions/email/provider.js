// Email provider adapter. The spec says to ask Shay before choosing a provider
// and before turning on any Auto email in production, so the default is
// "simulate": messages are rendered and logged to /emailLog but not delivered.
//
// To go live later: set settings/cycle.emailSendingEnabled = true and implement
// one adapter below (Resend or Postmark), with its API key stored as a Functions
// secret: `firebase functions:secrets:set EMAIL_API_KEY`. Never commit the key.

export async function deliver(message, { enabled, provider, apiKey }) {
  if (!enabled || !provider || !apiKey) {
    console.log(`[email:simulated] to=${message.to.join(',')} subject="${message.subject}"`);
    return { status: 'simulated', providerId: null };
  }
  if (provider === 'resend') {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: message.from, to: message.to, reply_to: message.replyTo,
        subject: message.subject, html: message.html, text: message.text,
      }),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return { status: 'sent', providerId: json.id ?? null };
  }
  if (provider === 'postmark') {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: { 'X-Postmark-Server-Token': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        From: message.from, To: message.to.join(','), ReplyTo: message.replyTo,
        Subject: message.subject, HtmlBody: message.html, TextBody: message.text, MessageStream: 'outbound',
      }),
    });
    if (!res.ok) throw new Error(`Postmark ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return { status: 'sent', providerId: json.MessageID ?? null };
  }
  throw new Error(`Unknown email provider: ${provider}`);
}
