// Needs attention queue (spec 7.8). The same logic powers the weekday digest email.
import { collection, query, where, getDocs } from 'firebase/firestore';
import { db } from './fb.js';
import { $$, esc } from './dom.js';
import { state } from './staff.js';
import { needsAttention } from './shared/attention.js';

export async function renderAttention(root) {
  root.dataset.view = 'attention';
  const uploads = (await getDocs(query(collection(db, 'documents'), where('reviewStatus', '==', 'received'))))
    .docs.map((d) => d.data());
  // Failed emails. Josh's query must exclude the aid stream (the rules refuse it otherwise).
  const streams = state.has('admin') ? ['admissions', 'internal', 'aid'] : ['admissions', 'internal'];
  const failed = (await getDocs(query(collection(db, 'emailQueue'), where('status', '==', 'failed'), where('stream', 'in', streams)))).size;
  const items = [
    ...(failed ? [{ kind: 'emailFailed', severity: 'high', label: `${failed} email(s) failed to send`, link: '#email' }] : []),
    ...needsAttention([...state.applicants.values()], uploads, state.settings, new Date(), { transcriptChecker: state.has('admin') }),
  ];
  if (root.dataset.view !== 'attention') return; // user navigated away while loading
  root.innerHTML = `<div style="max-width:860px;margin:0 auto">
    <h2>Needs attention</h2>
    <p class="muted small">Also emailed to admissions staff every weekday at 7:30 am.</p>
    ${items.length ? `<ul class="att">${items.map((i) => `<li class="${i.severity}">
      <span>${esc(i.label)}</span>
      ${i.applicantId ? `<button class="btn small" data-open="${esc(i.applicantId)}">Open</button>` : ''}${i.link ? `<a class="btn small" href="${i.link}">Open</a>` : ''}</li>`).join('')}</ul>`
      : '<div class="panel"><p>Nothing needs attention right now.</p></div>'}
  </div>`;
  $$('[data-open]', root).forEach((b) => b.onclick = () => {
    state.expanded = b.dataset.open;
    location.hash = '#board';
  });
}
