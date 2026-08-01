# Interview prep: Photon case study (60 min: 15 demo / 45 discussion)

## What this is

A clinician-facing AI assistant that triages patient prescription refill requests, running live against Photon's real sandbox (Neutron). Framed around a psychiatry specialty clinic so controlled-substance gating is the centerpiece, not an edge case. Next.js 16 / TypeScript / App Router.

Key files, if I need to point at something live:
- `lib/photon/client.ts` - OAuth2 client-credentials exchange + GraphQL wrapper, two domains, two auth schemes
- `lib/photon/api.ts`, `queries.ts`, `types.ts`, `eligibility.ts` - typed Photon calls + pure eligibility/controlled-substance logic
- `lib/agent/triage.ts` - the orchestration and the gating decision (this is the file to have open during discussion)
- `lib/agent/state.ts` - in-memory pending-action registry
- `app/api/agent/{triage,confirm,undo}/route.ts` - SSE stream, confirm/decline/reopen
- `components/chat/*` - clinician chat UI + separate debug trace panel
- `scripts/seed-sandbox.ts` - seeds real test patients via `createPatient`

---

## 1. Assumptions

- **Specialty**: psychiatry. A small clinic prescribing controlled substances routinely, not occasionally.
- **Users**: prescribing clinicians at that clinic, the ones actually clicking confirm/decline.
- **Workflow**: an inbound refill request. Assumed to arrive by phone or patient portal, since Photon has no object representing "a patient is asking for a refill" - I had to synthesize that entirely outside the API.
- **Deliberately not built**: a real patient messaging channel (there's a preview of what the patient would see, not a send path), real provider OAuth login (running on M2M credentials instead), persistent state (in-memory only, documented as such, not hidden).

## 2. Product decisions and tradeoffs

- **Why refill triage**: it's a real, high-frequency time sink for clinicians, and it maps directly onto Photon's actual API surface (patient, medication history, allergy, prescription) instead of stretching the platform to fit an idea.
- **Why psychiatry**: it makes controlled-substance gating the centerpiece of the design instead of a rare branch nobody exercises in a demo.
- **Why gate every send behind a human click, even routine ones**: an agent should never become the last line of defense on a prescription, full stop. But I didn't want that principle to punish the common case - routine refills get a lighter one-click treatment (a pre-queued, undoable local draft note) so the design doesn't make the 90% case feel as heavy as the 10% case. Review cases get no such head start; the clinician has to read the "why I'm asking" explanation first, on purpose.
- **Why attempt the real Photon write every single time instead of jumping straight to simulated**: it's honest about the actual integration boundary. I'd rather the demo visibly hit the M2M scope wall and recover than quietly fake success.
- **Decline is undoable, confirm is not**: declining never touches Photon, so undo is free. Confirm is either a real or a documented-simulated write, and that's treated as final, no reopening.

## 3. Technical approach / what changes before production

- Move pending-action + draft-note state from in-memory `Map`s (`lib/agent/state.ts`) to Redis or a DB table keyed by action id - right now a triage handled by one process can't be confirmed by a request landing on another instance, and nothing survives a cold start.
- Swap M2M client-credentials for real provider OAuth (Authorization Code flow) for anything that actually writes - this is required, not optional, since M2M can't create prescriptions at all (see below).
- Replace the fallback controlled-substance/interaction lookup table with a real clinical drug database - the fallback exists because Photon's own fields here weren't fully confirmable live.
- Add audit logging of every AI recommendation and every clinician decision - currently nothing is persisted anywhere, which is disqualifying for a real clinical tool.
- Add real rate-limiting/backoff on Photon calls - currently naive, fine for a demo, not for volume.
- Replace the patient-message preview with a real messaging channel (SMS/portal).

## 4. Where Photon already creates leverage

- One typed GraphQL surface spanning patient, medication catalog, history, allergy, interaction screening, and prescription-write is genuinely valuable - a small clinic has no business building any one of those pieces itself, let alone all of them.
- The sandbox (Neutron) mirrors production behavior (minus actual pharmacy transmission), which let me iterate fast without worrying about accidentally sending a real prescription.
- The interaction/allergy screening endpoint, when it works, is exactly the kind of clinical safety net a small clinic could never build in-house.

## 5. Most important opportunities to improve Photon

Ranked by how much they'd change this exact workflow, worth saying plainly rather than softening:

1. **No inbound "refill request" primitive at all.** Photon models patients, prescriptions, orders - nothing represents "a patient is asking for a refill." For a company positioning itself as prescription infrastructure, this is the single biggest gap for exactly this kind of clinician tool. I had to mock the queue entirely outside Photon.
2. **M2M tokens can't write prescriptions, and it's not documented anywhere obvious.** Confirmed via live token introspection: granted scopes were `read:patient write:patient read:prescription read:order write:order write:invite read:invite read:organization` - no `write:prescription`. Found this by calling the real `createPrescription` mutation, getting a permission-denied response, then checking the token's own scope list. Should be explicit and discoverable, ideally with an error message that says "you need a provider token for this" instead of a generic denial.
3. **Two GraphQL domains, two auth schemes, barely documented.** `api.neutron.health/graphql` takes standard `Authorization: Bearer`. `clinical-api.neutron.health/graphql` (interaction/allergy screening) rejects that outright and wants `x-photon-auth-token` plus `x-photon-auth-token-type`. I only found this by testing both transports directly. Even after fixing the header, clinical-domain calls from the M2M client still 401 ("provided authentication token is invalid") - unresolved whether that's a remaining transport detail or the same missing-scope shape as #2. Should be unified or loudly documented either way.
4. **No read-back queries for allergies or fill history.** `Patient.allergyStatus` is a readable enum (NOT_DOCUMENTED / NO_KNOWN_ALLERGIES / ALLERGIES_SET) but there's no confirmed query for the actual allergy list - only a write path via createPatient/updatePatient. Fill history has to be reconstructed from `medicationHistory` entries created at patient-creation time; there's no dedicated "get fills / days-supply / last-fill-date" query. For an integration whose whole job is prescription lifecycle, this makes real eligibility computation harder than it should be.
5. **llms.txt, the docs' own AI-agent index, is incomplete.** Pages for placing orders and the prescription-events webhook were missing from it twice in a row - had to find them via web search. Undermines the "built for AI agents to consume" pitch of publishing that index at all.

Smaller, worth a footnote: `createPrescription`'s medication argument name conflicts across doc pages (`treatmentId` vs `medicationId`), only resolved by trial against the sandbox. No lightweight seed-patient mutation either - `createPatient` works fine for seeding but there's no dev affordance for "give me 5 fake patients with realistic histories."

## 6. How to measure success

- **Clinician minutes saved per refill.** Baseline: manual chart pull + eligibility check + Rx entry, roughly 3-5 min. Target: under 30 seconds of review for routine cases.
- **% of refill volume safely auto-triaged routine vs. flagged for review**, with a target false-negative rate of effectively zero - a missed safety flag is the one number that can never regress, full stop.
- **Patient turnaround time**, request to sent/reviewed.
- **Clinician trust and adoption**: opt-in rate, and override rate - how often a clinician manually declines something the system called "routine." A rising override rate means the gating is miscalibrated, not that clinicians are being difficult.

## 7. What's next

- **In progress right now**: a refill-queue/batch view (15-25 requests a day is the real clinic volume, and a single-request chat doesn't demonstrate "scaling operations" at all), plus a patient-side message preview since the build has been clinician-only so far.
- Real patient messaging channel (SMS/portal) instead of a preview.
- Real provider OAuth for genuine sends, not simulated ones.
- PDMP (prescription drug monitoring program) integration for controlled-substance refills - Photon doesn't expose this today, and it would be a meaningful clinical safety addition for exactly this specialty.
- Extend beyond refills to prior-authorization workflows - almost identical shape ("AI drafts, human decides"), same gating philosophy applies directly.
