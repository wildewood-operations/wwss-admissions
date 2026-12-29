// Default email templates. Staff can override subject/body/mode without code by
// creating /emailTemplates/{key} with { subject, body, mode }. {{var}} placeholders
// are filled from the message's vars. Body is simple text: blank lines become
// paragraphs, "- " lines become bullets, [text](url) becomes a link.
//
// mode: 'auto' sends on its own; 'draft' waits for approval (Josh, or Shay for aid).
// stream: 'admissions' (reply-to admissions@), 'aid' (reply-to financialaid@,
// hidden from Josh), 'internal' (to staff).

export const BRAND = {
  school: 'Wildewood Secondary School',
  navy: '#163A5C',
  tagline: 'Balance by design. Progress with intention.',
  address: '68 Vanderbilt Avenue, Norwood, MA',
  website: 'wildewoodsecondaryschool.org',
  admissionsEmail: 'admissions@wildewoodschool.org',
  aidEmail: 'financialaid@wildewoodschool.org',
  phone: '(781) 670-7733',
};

export const TEMPLATES = {
  applicationReceived: {
    stream: 'admissions', mode: 'auto',
    subject: "We received {{studentFirst}}'s application",
    body: `Dear {{guardianNames}},

Thank you for applying to Wildewood Secondary School. We received {{studentFirst}}'s application for grade {{grade}}.

You now have a family portal where you can see where things stand, upload documents and confirm your tour and interview. Sign in with this email address (no password needed):

[Open your family portal]({{portalUrl}})

{{lateNote}}

We'll send a separate note about the next step.

Warmly,
The Wildewood Admissions Team`,
  },

  round2Request: {
    stage: 'round2', stream: 'admissions', mode: 'auto',
    subject: 'Next step for {{studentFirst}}: sign the records release',
    body: `Dear {{guardianNames}},

Please do this first in your family portal, by {{round2Due}}:

{{round2Items}}

[Open your family portal]({{portalUrl}})

{{transcriptNote}}

Warmly,
The Wildewood Admissions Team`,
  },

  // Goes to the student's school, only after the parent signs the release.
  transcriptRequest: {
    stream: 'admissions', mode: 'auto',
    subject: 'Transcript request for {{studentName}}',
    body: `To the records office at {{school}},

{{studentName}} is applying to Wildewood Secondary School. Please send us the official transcript for {{years}}, including the current year so far, by {{due}}.

Please email it to ${BRAND.admissionsEmail}, or mail it to ${BRAND.address}. If you need anything else to release these records, reply to this email or call ${BRAND.phone}.

**Signed release**

{{releaseText}}

Signed electronically by {{signer}} on {{signedOn}}.

Thank you,
The Wildewood Admissions Team`,
  },

  missingSections: {
    stream: 'admissions', mode: 'auto',
    subject: "A few parts of {{studentFirst}}'s application are missing",
    body: `Dear {{guardianNames}},

While logging {{studentFirst}}'s application, we noticed these parts are missing or incomplete:

{{missingList}}

You can upload a completed copy of the missing pages in your family portal, or email them to ${BRAND.admissionsEmail}.

[Open your family portal]({{portalUrl}})

Warmly,
The Wildewood Admissions Team`,
  },

  deadlineReminder: {
    stream: 'admissions', mode: 'draft',
    subject: 'Applications to Wildewood Secondary School are due {{appDeadline}}',
    body: `Dear {{guardianName}},

Thank you for your interest in Wildewood Secondary School. This is a friendly reminder that applications for our founding class are due **{{appDeadline}}**.

- No application fee and no admissions testing
- Email the completed application to ${BRAND.admissionsEmail}, or drop off a paper copy
- After you apply, you'll get a family portal to track everything

{{applicationLink}}

Questions? Just reply to this email or call ${BRAND.phone}. If {{studentFirst}} has chosen another path, reply and let us know and we'll stop sending reminders.

Warmly,
The Wildewood Admissions Team`,
  },

  staffMessage: {
    stream: 'admissions', mode: 'auto',
    subject: '{{subject}}',
    body: '{{body}}',
  },

  // Deliberately names no document: it may be a health form, and Josh approves this.
  enrollmentItemReturned: {
    stream: 'admissions', mode: 'draft',
    subject: "One of {{studentFirst}}'s enrollment items needs another look",
    body: `Dear {{guardianNames}},

We looked at the enrollment items you sent for {{studentFirst}}, and one of them needs a new copy. The details are in your family portal:

[Open your family portal]({{portalUrl}})

Warmly,
The Wildewood Admissions Team`,
  },

  uploadReceived: {
    stream: 'internal', mode: 'auto',
    subject: 'Upload received: {{studentName}} ({{category}})',
    body: `{{uploader}} uploaded a {{category}} document for {{studentName}}.

[Open the tracker]({{trackerUrl}})`,
  },

  dailyDigest: {
    stream: 'internal', mode: 'auto',
    subject: 'Admissions: {{count}} items need attention',
    body: `Good morning {{staffFirst}},

{{digestList}}

[Open the tracker]({{trackerUrl}})`,
  },
};

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function fill(text, vars) {
  return String(text).replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? ''));
}

/** Converts the simple body format to HTML. Escapes everything first. */
export function bodyToHtml(body) {
  const blocks = String(body).trim().split(/\n\s*\n/);
  return blocks.map((block) => {
    const lines = block.split('\n');
    const inline = (l) => esc(l)
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
        (_, t, u) => `<a href="${u}" style="color:${BRAND.navy};font-weight:600">${t}</a>`)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    if (lines.every((l) => l.trim().startsWith('- '))) {
      return `<ul style="margin:0 0 16px 20px;padding:0">${lines.map((l) => `<li style="margin:4px 0">${inline(l.trim().slice(2))}</li>`).join('')}</ul>`;
    }
    return `<p style="margin:0 0 16px">${lines.map(inline).join('<br>')}</p>`;
  }).join('');
}

export function bodyToText(body) {
  return String(body).replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1: $2').replace(/\*\*(.+?)\*\*/g, '$1');
}

export function wrapHtml(innerHtml, { replyTo, logoUrl } = {}) {
  return `<!doctype html><html><body style="margin:0;background:#f4f1ea;font-family:Georgia,'Times New Roman',serif;color:#1f2a33">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff">
<tr><td style="background:${BRAND.navy};padding:22px 32px;color:#ffffff;font-size:20px;letter-spacing:.5px">
  ${logoUrl ? `<img src="${esc(logoUrl)}" alt="${BRAND.school}" width="260" style="display:block;width:260px;max-width:100%;height:auto;border:0">` : BRAND.school}
</td></tr>
<tr><td style="padding:32px;font-size:16px;line-height:1.55">${innerHtml}</td></tr>
<tr><td style="background:${BRAND.navy};padding:20px 32px;color:#dbe4ec;font-size:13px;line-height:1.6">
  <em>${BRAND.tagline}</em><br>
  ${BRAND.address}<br>
  ${BRAND.website} &middot; ${esc(replyTo || BRAND.admissionsEmail)} &middot; ${BRAND.phone}
</td></tr>
</table></td></tr></table></body></html>`;
}
