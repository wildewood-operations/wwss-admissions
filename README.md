# WWSS Admissions

The admissions system for Wildewood Secondary School's founding class: a staff tracker, a family portal, and automatic email. Built to spec v0.5. **Phase 1** (staff tracker, intake, portal, transcript upload, Phase 1 emails) is in place, along with the security rules for every need-blind safeguard in spec 5.1.

| Part | Where |
|---|---|
| Staff tracker | `web/index.html`, `web/js/staff*.js` |
| Family portal | `web/portal.html`, `web/js/portal.js` |
| Business logic (shared by browser and server) | `functions/shared/` |
| Cloud Functions (emails, derived fields, aid viewer) | `functions/index.js`, `functions/email/` |
| Security rules | `firestore.rules`, `storage.rules` |
| Rules tests (emulator) | `tests/` |

No build step: the web app is plain ES modules plus the Firebase SDK from Google's CDN. GitHub Pages serves `web/` as is. (Vite was dropped because Windows Smart App Control blocks its unsigned native binary.)

## Run it locally

Needs Node 22+ and Java 21+ (for the Firebase emulators). Everything runs against a local **demo** project, so nothing touches real data or sends real email.

```powershell
npm install
cd functions; npm install; cd ..
```

Terminal 1, the emulators (Auth, Firestore, Storage, Functions). Your test data is saved to `emulator-data/` when you stop them with Ctrl+C, and loaded again next time:

```powershell
npm run emulators
```

Terminal 2, fake data, then the web server:

```powershell
npm run seed
```

```powershell
npm run dev
```

- Staff: http://localhost:5173. Sign in as `shay@example.org` (admin) or `josh@example.org`. In local mode the sign-in page shows the email link directly.
- Families: http://localhost:5173/portal.html. Sign in as `morgan.rivera@example.com`, or as any guardian email you enter in **New application**.
- **Side by side:** http://localhost:5173/dev.html shows the staff tracker and a phone-sized family portal together. Each side signs in separately, so you can be Shay on the left and a parent on the right and watch changes appear live. Local only; it is not deployed.
- Emulator dashboard: http://localhost:4000

## Tests

```powershell
npm test
```

This runs on its own separate emulators and temp folder, so it never touches the data you are clicking around in. It runs the security rules against the emulator (family isolation, role scoping, every need-blind rule, veto and lock), plus the completeness unit tests. CI runs the same tests on every push.

## Security model (read before changing rules)

- **Staff are keyed by email** in `staff/{email}` with a `roles` list. Access comes from that list, never from an email domain. An admin adds a person in **Admin**, and they can sign in right away with an email link.
- **Board members** are `external: true` with an `accessEndsAt` date. Access stops automatically after that date.
- **Need-blind (spec 5.1).** Nothing about financial aid is stored on `applicants`, and the rules reject any attempt to write it there. Aid lives in `aidFiles`, `aidDocuments`, `aidActivity` and `aidSettings`, readable only by:
  - the admin, with 2-step sign-in
  - the aid committee, with 2-step sign-in, after `settings/cycle.admissionLocked` is true, and only for students whose locked decision is eligible
  - the family it belongs to
- **Aid document bytes** are never readable from Storage by staff. Staff view them through the `openAidDocument` function, which re-checks the gate, writes `accessLog`, and returns the file for in-browser display.
- **Families** read `portal/{applicantId}`, a family-safe copy the server writes. They never read `applicants`, so internal notes, tags, votes and next actions can't leak.
- **Enrollment** opens per student only after an admitted decision is released. The server then creates `enrollments/{applicantId}`, which holds "done" / "to do" and nothing else. Until it exists, the rules refuse health records, contracts and enrollment consents, so none of that can reach the school before the decision. The records release is the one exception: it is signed first.
- **Health records** (`healthRecords`, and `enrollmentDocuments` with group `health`) are readable only by the family and people with the **Health records** role (`healthStaff`). The admin role alone doesn't open them.
- **Signed contracts** (group `contract`) are readable by the family and the admin only, because they show tuition and aid amounts.
- Staff open both through the `openEnrollmentDocument` function, which writes `accessLog`. There is no direct Storage read.
- **Consents** are append-only. Each stores the signer's typed name and sign-in email, the server's time and the form version. A change of mind is a new record. The wording of every version is kept in `consentForms/{key}/versions`. Only forms marked `signedIn: 'portal'` in `functions/shared/enrollment.js` are signed here (just the records release, marked `when: 'start'` so it comes before everything else). Media, trips, transportation and AI are planned for Canopy; changing the marker brings one back here.
- **The lock** (Admin > Need-Blind Lock) refuses to run while any applicant has no decision or an open veto window. That pre-check is in the web app; what the lock opens and freezes is enforced by the rules.
- **Logs are append-only.** `activity` (staff actions) and `accessLog` / `aidActivity` (aid views). Josh can't see the aid logs.
- **Conflicts of interest** block voting in the rules. Hiding a conflicted file from the board is a display setting.
- **2-step verification** needs Firebase Authentication upgraded to Identity Platform (free tier is fine). Use TOTP (an authenticator app) to avoid SMS charges.

- **Records release and transcripts** (decided Dec 29, 2026; logic in `functions/shared/records.js`). The release is the first thing a parent does. Once it's signed, the server emails the address in `schoolEmail` for grade 8 and every high school year so far. The server re-checks the signature every time; no request can go out without one. Families can't upload transcripts unless the admin sets `recordsFrom: 'family'` (homeschool). Only the admin can change either field. **The release must be published in Admin before the first family gets an invite.**
- **Interview notes** (logic in `functions/shared/interview.js`). Six scored habits from the Core of Learning, 1 to 4; DiSC is recorded but never scored. Drafts are private to their author, submitted notes are final unless the admin sends them back, and an interviewer can't open another interviewer's notes until their own are in. **The questions are never in this repo**, because the repo and site are public: they live in `/interviewGuide` and are edited in Admin. **Google Meet answers** (`functions/shared/meet-notes.js`, `web/js/meet-file.js`): the browser reads a Meet transcript, finds each question and copies the family's words under that habit into `/interviewRecords/{applicantId}`. No AI service is used, the file is never uploaded, someone reviews it before saving, and it never fills in a score. A local draft can sit in `private/interview-guide.json` (git-ignored).
- **Logging applications** is admin only (Shay). Admissions communications can edit an applicant once it's logged, but not create one.

## Email

Emails queue in `emailQueue` and the `onEmailQueued` function sends them. The default is **simulated**: rendered and logged in **Email > Sent log** with a preview, but not delivered. To go live (ask Shay first, per spec 13):

1. Choose Resend or Postmark. Verify `wildewoodschool.org` with the provider's DNS records.
2. Run `firebase functions:secrets:set EMAIL_API_KEY`. Never commit the key.
3. Set `emailProvider` (`resend` or `postmark`) on `settings/cycle`, then tick "Actually deliver email" in **Admin**.

**Editing wording without code:** create a document `emailTemplates/{key}` with `subject`, `body` and optionally `mode` (`auto` / `draft`). The keys and default text are in `functions/email/templates.js`. In the body, a blank line starts a paragraph, `- ` makes a bullet, and `[text](url)` makes a link.

Quiet hours (8 pm to 7 am Eastern) hold family email. A scheduled job sends it in the morning.

## Production setup (one time)

1. Create the Firebase project under the **WWSS Gmail account**. Add Shay as a second owner, and set the billing budget alert at $10 on the school's card (Blaze plan).
2. Enable Email link sign-in (Authentication > Sign-in method). Add the GitHub Pages domain to Authorized domains.
3. Paste the web config into `web/js/config.js` (`PROD_CONFIG`).
4. Set `.firebaserc` `default` to the real project id. Then deploy the rules and functions:

   ```powershell
   npx firebase deploy --only firestore,storage,functions
   ```
5. Create the first admin. In the Firebase console, add a document `staff/{your email}` with `roles: ["admin"]`, `active: true`, `email`, `name`. After that, add everyone else from **Admin**.
6. In **Admin**, set the portal and tracker URLs to the live addresses.
7. **Let the browser open files securely.** Staff view documents through the security rules (no shareable links), which needs a CORS setting on the storage bucket, once. Put the live site's address in a file `cors.json`:

   ```json
   [{ "origin": ["https://YOUR-PAGES-ADDRESS"], "method": ["GET"], "maxAgeSeconds": 3600 }]
   ```

   Then run:

   ```powershell
   gcloud storage buckets update gs://YOUR-BUCKET --cors-file=cors.json
   ```
8. **Backups:** turn on Firestore point-in-time recovery (Firestore > Disaster recovery). It keeps a rolling 7 days and costs pennies at this size.
9. **2-step verification:** in Authentication > Settings, upgrade to Identity Platform (free under 50,000 monthly users) and enable multi-factor with **TOTP** (Google Authenticator or any authenticator app). Don't enable SMS: it's charged per text, and TOTP is free.
10. **Sign in with Google:** in Authentication > Sign-in method, enable **Google** (free). Under Authentication > Settings > Authorized domains, add the live site's domain (e.g. `wildewood-operations.github.io`). Anyone can then use the Google button, but they only get in if their email is on the staff list (Admin) or is a guardian email on an application. Email links keep working for everyone else.
11. **Choose From Google Drive** (interview form, free). In Google Cloud console, project `wwss-admissions`: (a) enable the **Google Picker API** and **Google Drive API**; (b) Google Auth Platform > Data Access: add the `drive.file` scope, and nothing wider; (c) Clients: create a **Web application** client with the live site's address as an authorized JavaScript origin; (d) Credentials: create an API key limited to the Google Picker API and to the websites `https://wildewood-operations.github.io/*` and `https://docs.google.com/*`. Put the client ID and key in `DRIVE_CONFIG` in `web/js/config.js`. Never commit the client secret (it isn't used). When the custom domain goes live, add it in (c) and (d).
12. GitHub: Settings > Pages > Source: **GitHub Actions**. Pushing to `main` tests and deploys `web/`.

## End of cycle (this portal is temporary, Jan to May 2027)

After enrollment closes and any aid appeal window ends:

1. Export what the school keeps: enrolled students (for Canopy), the final decisions, and aid award amounts.
2. Delete the Firebase project. That deletes every document, upload, backup and account in one step, which is the simplest way to meet the WISP retention rules.

## Rolling over to next cycle

Change the dates on `settings/cycle` (`cycle`, `appDeadline`, `round2Deadline`, `aidApplicationDeadline`, `aidDeadline`, `lockTargetDate`, `decisionReleaseAt`, `depositDeadline`, `depositRefundUntil`), check `vetoWindowHours` and the deposit terms, set `admissionLocked: false`, and archive last cycle's applicants. A rollover script comes in a later phase.

## What's next (spec section 12)

- Phase 2 (Jan 15): aid interest question and uploads in the portal, Shay's aid document check view, aid emails
- Phase 3 (Jan 30): .ics invites, interview reminders (scheduling and the notes form are built)
- Phase 4 (Feb 20): committee accounts and guidelines, voting UI (three votes; the Head of School breaks ties), veto (24 hours, `vetoWindowHours`), aid committee view (the lock button is built). The rules for these are already in place and tested.
- Phase 5 (Mar 5): decision letters and the scheduled Mar 10 release
- Phase 6 (Mar 10): enrollment (checklist, health records and consents are built; the welcome steps and Canopy hand-off are left)
