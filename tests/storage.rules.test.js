import { describe, it, before as beforeAll, beforeEach, after as afterAll } from 'node:test';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { ref, uploadBytes, getBytes } from 'firebase/storage';
import { doc, updateDoc } from 'firebase/firestore';
import { makeEnv, seed, as, P } from './helpers.js';

let env;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

const st = (who, opts) => as(env, who, opts).storage();
const pdf = new Uint8Array([37, 80, 68, 70]); // "%PDF"
const PDF = { contentType: 'application/pdf' };

async function putAsAdmin(path) {
  await env.withSecurityRulesDisabled((ctx) => uploadBytes(ref(ctx.storage(), path), pdf, PDF));
}

describe('Storage: family documents', () => {
  beforeEach(async () => {
    await env.clearFirestore(); await env.clearStorage(); await seed(env);
    await putAsAdmin('families/famA/applicants/appA/transcript/t.pdf');
    await putAsAdmin('families/famB/applicants/appB/transcript/t.pdf');
    await putAsAdmin('families/famA/applicants/appA/recommendation/r.pdf');
  });

  it('family A uploads to its own folder', () =>
    assertSucceeds(uploadBytes(ref(st(P.parentA), 'families/famA/applicants/appA/other/new.pdf'), pdf, PDF)));
  it('families cannot upload a transcript unless they are the source (homeschool)', async () => {
    const up = () => uploadBytes(ref(st(P.parentA), 'families/famA/applicants/appA/transcript/new.pdf'), pdf, PDF);
    await assertFails(up());
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'applicants/appA'), { recordsFrom: 'family' }));
    await assertSucceeds(up());
  });
  it('Josh files a transcript the school emailed', () =>
    assertSucceeds(uploadBytes(ref(st(P.josh), 'families/famA/applicants/appA/transcript/school.pdf'), pdf, PDF)));
  it("family A cannot upload into family B's folder", () =>
    assertFails(uploadBytes(ref(st(P.parentA), 'families/famB/applicants/appB/other/new.pdf'), pdf, PDF)));
  it("family A cannot read family B's files", () =>
    assertFails(getBytes(ref(st(P.parentA), 'families/famB/applicants/appB/transcript/t.pdf'))));
  it('family cannot read a recommendation letter', () =>
    assertFails(getBytes(ref(st(P.parentA), 'families/famA/applicants/appA/recommendation/r.pdf'))));
  it('rejects disallowed file types', () =>
    assertFails(uploadBytes(ref(st(P.parentA), 'families/famA/applicants/appA/other/x.exe'), pdf,
      { contentType: 'application/x-msdownload' })));
  it('files cannot be overwritten', () =>
    assertFails(uploadBytes(ref(st(P.parentA), 'families/famA/applicants/appA/transcript/t.pdf'), pdf, PDF)));
  it('a reviewer reads a transcript on a complete file', () =>
    assertSucceeds(getBytes(ref(st(P.boardA), 'families/famA/applicants/appA/transcript/t.pdf'))));
  it('a reviewer cannot read a transcript on an incomplete file', () =>
    assertFails(getBytes(ref(st(P.boardA), 'families/famB/applicants/appB/transcript/t.pdf'))));
  it('an outsider reads nothing', () =>
    assertFails(getBytes(ref(st(P.outsider), 'families/famA/applicants/appA/transcript/t.pdf'))));
});

describe('Storage: aid documents', () => {
  beforeEach(async () => {
    await env.clearFirestore(); await env.clearStorage(); await seed(env, { locked: true });
    await putAsAdmin('aid/famA/appA/1040.pdf');
  });

  it('family uploads and re-reads its own aid document', async () => {
    await assertSucceeds(uploadBytes(ref(st(P.parentA), 'aid/famA/appA/w2.pdf'), pdf, PDF));
    await assertSucceeds(getBytes(ref(st(P.parentA), 'aid/famA/appA/1040.pdf')));
  });
  it("family B cannot read family A's aid document", () =>
    assertFails(getBytes(ref(st(P.parentB), 'aid/famA/appA/1040.pdf'))));
  it('Josh cannot read aid documents', () =>
    assertFails(getBytes(ref(st(P.josh), 'aid/famA/appA/1040.pdf'))));
  it('staff never read aid bytes directly, even admin and aid committee (logged function only)', async () => {
    await assertFails(getBytes(ref(st(P.shay, { mfa: true }), 'aid/famA/appA/1040.pdf')));
    await assertFails(getBytes(ref(st(P.mark, { mfa: true }), 'aid/famA/appA/1040.pdf')));
  });
});
