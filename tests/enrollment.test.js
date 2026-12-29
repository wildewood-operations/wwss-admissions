import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enrollmentChecklist, enrollmentIsOpen, ALL_CONSENT_FORMS, CONSENT_FORMS, PORTAL_FORMS } from '../functions/shared/enrollment.js';
import { lockBlockers } from '../functions/shared/lock.js';

const forms = Object.fromEntries(ALL_CONSENT_FORMS.map((f) => [f.key, { version: 1, minVersion: 1, required: f.required }]));
const sign = (form, decision = 'agreed', formVersion = 1, seconds = 1) => ({ form, decision, formVersion, signedAt: { seconds } });
const full = () => ({
  applicant: { phases: { enrollment: { steps: { signed: { status: 'done' }, deposit: { status: 'done' } } } } },
  health: { allergiesNone: true, medicationNone: true, contacts: [{ name: 'A', phone: '1' }, { name: 'B', phone: '2' }] },
  docs: [{ kind: 'immunizations', reviewStatus: 'received' }, { kind: 'physical', reviewStatus: 'accepted' }],
  consents: ALL_CONSENT_FORMS.map((f) => sign(f.key)), forms, asked: ALL_CONSENT_FORMS,
});

describe('Enrollment checklist', () => {
  it('is complete when everything is in', () => assert.equal(enrollmentChecklist(full()).complete, true));
  it('has no consent forms: the release is signed first, the rest are in Canopy', () => {
    assert.deepEqual(PORTAL_FORMS.map((f) => f.key), ['recordsRelease']);
    assert.deepEqual(CONSENT_FORMS, []);
    const d = full(); delete d.asked; d.forms = {}; d.consents = [];
    const list = enrollmentChecklist(d);
    assert.equal(list.complete, true); assert.ok(!Object.keys(list.items).some((k) => k.startsWith('consent_')));
  });
  it('declining every optional form does not block enrollment', () => {
    const d = full();
    d.consents = ALL_CONSENT_FORMS.map((f) => sign(f.key, f.required ? 'agreed' : 'declined'));
    assert.equal(enrollmentChecklist(d).complete, true);
  });
  it('declining a form that is required does block', () => {
    const d = full(); d.consents.push(sign('recordsRelease', 'declined', 1, 9));
    assert.equal(enrollmentChecklist(d).items.consent_recordsRelease, 'todo');
  });
  it('the latest answer counts', () => {
    const d = full(); d.consents.unshift(sign('recordsRelease', 'declined', 1, 0));
    assert.equal(enrollmentChecklist(d).complete, true);
  });
  it('old signatures count until the admin asks for new ones', () => {
    const d = full();
    d.forms = { ...forms, media: { version: 2, minVersion: 1, required: false } };
    assert.equal(enrollmentChecklist(d).complete, true);
    d.forms.media.minVersion = 2;
    assert.equal(enrollmentChecklist(d).items.consent_media, 'todo');
  });
  it('an unpublished form keeps the checklist open', () => {
    const d = full(); d.forms = { ...forms }; delete d.forms.trips;
    assert.equal(enrollmentChecklist(d).items.consent_trips, 'notReady');
    assert.equal(enrollmentChecklist(d).complete, false);
  });
  it('a health form that was sent back is needed again; an uploaded contract waits', () => {
    const d = full(); d.docs[1].reviewStatus = 'needsChanges';
    d.applicant.phases.enrollment.steps.signed.status = 'inProgress';
    const { items, healthDone } = enrollmentChecklist(d);
    assert.equal(items.physical, 'todo'); assert.equal(healthDone, false); assert.equal(items.contract, 'review');
  });
  it('opens only for a released, admitted decision', () => {
    assert.equal(enrollmentIsOpen({ decision: { value: 'admitted', released: false } }), false);
    assert.equal(enrollmentIsOpen({ decision: { value: 'waitlisted', released: true } }), false);
    assert.equal(enrollmentIsOpen({ decision: { value: 'admitted', released: true } }), true);
  });
});

describe('When decisions can be locked', () => {
  const now = new Date('2027-03-01T12:00:00Z');
  const apps = [{ id: 'a', firstName: 'Ada', lastName: 'T' }];
  it('not without a decision', () => assert.equal(lockBlockers(apps, {}, now).length, 1));
  it('not while the veto window is open', () =>
    assert.match(lockBlockers(apps, { a: { final: 'admitted', vetoWindowEndsAt: new Date('2027-03-02') } }, now)[0], /veto/));
  it('yes once the window has ended or the veto was used', () => {
    assert.deepEqual(lockBlockers(apps, { a: { final: 'admitted', vetoWindowEndsAt: new Date('2027-02-28') } }, now), []);
    assert.deepEqual(lockBlockers(apps, { a: { final: 'notAdmitted', vetoedBy: 't', vetoWindowEndsAt: new Date('2027-03-02') } }, now), []);
  });
});
