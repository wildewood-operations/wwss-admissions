// Unit tests for the inquiry spreadsheet import. No emulator needed.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// staff-inquiries.js imports browser modules, so load just the two pure functions.
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../web/js/staff-inquiries.js', import.meta.url), 'utf8');
const pure = src.slice(src.indexOf('// ------------------------------------------------------------------ CSV'));
const mod = await import(`data:text/javascript,${encodeURIComponent(`const normEmail = (e) => String(e ?? '').trim().toLowerCase();\n${pure}`)}`);

describe('CSV import', () => {
  it('handles quotes, commas in names, and Windows line endings', () => {
    const rows = mod.parseCsv('Name,Email\r\n"Rivera, Morgan",M@Example.com\r\n"Say ""hi""",x@y.com\r\n');
    assert.deepEqual(rows, [['Name', 'Email'], ['Rivera, Morgan', 'M@Example.com'], ['Say "hi"', 'x@y.com']]);
  });
  it('maps a typical open house RSVP export', () => {
    const csv = 'First Name,Last Name,Email Address,Phone,Student Name,Grade in Fall 2027,Attended?\n'
      + 'Morgan,Rivera,MORGAN@example.com,555-0100,Avery Rivera,9th,Yes\n'
      + 'Sam,Okafor,sam@example.com,,Riley Okafor,11,no\n';
    const [a, b] = mod.mapRows(mod.parseCsv(csv));
    assert.deepEqual(a, { guardianName: 'Morgan Rivera', email: 'morgan@example.com', phone: '555-0100', studentFirst: 'Avery', studentLast: 'Rivera', grade: 9, attendedOpenHouse: true, notes: '' });
    assert.equal(b.attendedOpenHouse, false);
    assert.equal(b.grade, 11);
  });
  it('leaves attendance unknown when there is no attended column', () => {
    const [a] = mod.mapRows(mod.parseCsv('Parent Name,Email\nPat Lee,pat@example.com\n'));
    assert.equal(a.guardianName, 'Pat Lee');
    assert.equal(a.attendedOpenHouse, null);
  });
  it('reads an RSVP export: parent names, notes and party size kept, attendance left unknown', () => {
    const csv = '"First name","Last name","Email","Entering grade (Fall 2027)","RSVP party size","RSVP notes","Latest RSVP date"\n'
      + '"Robin","Fakename-Example","Robin.F@Example.com","10","2","She would be repeating 10th grade","2026-12-01"\n'
      + '"Lee","Sample","lee@example.com","9","","","2026-11-03"\n\n';
    const [a, b] = mod.mapRows(mod.parseCsv(csv));
    assert.equal(a.guardianName, 'Robin Fakename-Example');
    assert.equal(a.email, 'robin.f@example.com');
    assert.equal(a.grade, 10);
    assert.equal(a.attendedOpenHouse, null);
    assert.equal(a.notes, 'She would be repeating 10th grade · RSVP for 2');
    assert.equal(b.notes, '');
  });
});
