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
- **API over MCP**: built directly against Photon's GraphQL API rather than the MCP server preview. The gating logic (fail-closed review routing, the exact sequence of checks, what counts as "inconclusive") is the actual trust layer of this app - I wanted that orchestration explicit and in my own code, not delegated to an off-the-shelf tool-call loop. Worth revisiting for a version of this where the "agent" part is doing more open-ended reasoning rather than a fixed checklist.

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
3. **Two GraphQL domains, two auth schemes, barely documented.** `api.neutron.health/graphql` takes standard `Authorization: Bearer`. `clinical-api.neutron.health/graphql` (interaction/allergy screening) rejects that outright and wants `x-photon-auth-token` plus `x-photon-auth-token-type`. I only found this by testing both transports directly. Even after fixing the header, clinical-domain calls from the M2M client still 401 ("provided authentication token is invalid") - unresolved whether that's a remaining transport detail or the same missing-scope shape as #2. Should be unified or loudly documented either way. **Live effect on this demo**: every single refill request currently routes to clinician review, even well-matched routine ones, because the gating logic treats "the screen couldn't run" the same as "the screen found something." That's the fail-closed design working correctly against a broken dependency, not a bug - but it does mean the "Confirm all routine" bulk action has nothing to act on against this specific sandbox right now. Mitigated for demo purposes with a local, clearly-labeled fallback interaction check (see lib/agent/local-interaction-check.ts) that runs only when the real screen fails - it never claims to be Photon's real screen, and the debug trace always shows the real 401 first.
4. **No read-back queries for allergies or fill history.** `Patient.allergyStatus` is a readable enum (NOT_DOCUMENTED / NO_KNOWN_ALLERGIES / ALLERGIES_SET) but there's no confirmed query for the actual allergy list - only a write path via createPatient/updatePatient. Fill history has to be reconstructed from `medicationHistory` entries created at patient-creation time; there's no dedicated "get fills / days-supply / last-fill-date" query. For an integration whose whole job is prescription lifecycle, this makes real eligibility computation harder than it should be.
5. **llms.txt, the docs' own AI-agent index, is incomplete.** Pages for placing orders and the prescription-events webhook were missing from it twice in a row - had to find them via web search. Undermines the "built for AI agents to consume" pitch of publishing that index at all.

Smaller, worth a footnote: `createPrescription`'s medication argument name conflicts across doc pages (`treatmentId` vs `medicationId`), only resolved by trial against the sandbox. No lightweight seed-patient mutation either - `createPatient` works fine for seeding but there's no dev affordance for "give me 5 fake patients with realistic histories."

## 6. How to measure success

- **Clinician minutes saved per refill.** Baseline: manual chart pull + eligibility check + Rx entry, roughly 3-5 min. Target: under 30 seconds of review for routine cases.
- **% of refill volume safely auto-triaged routine vs. flagged for review**, with a target false-negative rate of effectively zero - a missed safety flag is the one number that can never regress, full stop.
- **Patient turnaround time**, request to sent/reviewed.
- **Clinician trust and adoption**: opt-in rate, and override rate - how often a clinician manually declines something the system called "routine." A rising override rate means the gating is miscalibrated, not that clinicians are being difficult.

## 7. What's next

- **Done since the first pass**: the refill-queue/batch view, a patient-side message preview, undo-decline, a psychiatry-specific reframe.
- Real patient messaging channel (SMS/portal) instead of a preview.
- **Real provider OAuth (Authorization Code flow) for genuine sends** - this is the single most important thing standing between this demo and a real deployable version. Everything else (queue, gating, UI) works as designed; the M2M-vs-provider-token boundary is a real Photon platform constraint, not a gap in this app.
- PDMP (prescription drug monitoring program) integration for controlled-substance refills - Photon doesn't expose this today, and it would be a meaningful clinical safety addition for exactly this specialty.
- Extend beyond refills to prior-authorization workflows - almost identical shape ("AI drafts, human decides"), same gating philosophy applies directly.

## 8. Live findings log

Running notes as things come up while building/demoing, not yet folded into the ranked list above. Kept here so nothing gets lost before the interview.

- **The provider-token requirement (see #2 above) is the one blocking dependency for a real deployment.** Concretely: to actually send a prescription, this app would need to implement Photon's Authorization Code OAuth flow, redirect the clinician to log in as themselves (not the app's M2M identity), and use THAT token for `createPrescription`. Everything else in this build (triage, gating, queue, UI) is otherwise production-shaped; this one piece is a genuine "needs Photon's real login flow" gap, not a shortcut I chose.
- **The clinical-domain 401 (see #3) currently makes every request in the queue route to review**, including well-matched routine ones - confirmed live, not a guess. Added a local fallback interaction check (see lib/agent/local-interaction-check.ts) so the demo can still show a routine path; always clearly labeled as a fallback, never presented as Photon's real screen result.
- **Even with that fallback clearing, requests still can't reach routine** - a second, independent gap (see #4: no read-back query for refills-remaining or days-supply-elapsed) means those two fields are always "Unknown" for every seeded patient, and the gating logic correctly refuses to auto-approve without them. Confirmed live: Priya/Sertraline and Elena/Lamotrigine clear both the allergy check and the local interaction fallback, but still flag for review on this basis alone. Two separate Photon-side gaps compounding on the same demo, not one bug wearing two names.
- **The queue's inline row-expansion felt cluttered in practice** (too much happening in a narrow, scrolling accordion). Restructured so clicking a row opens its detail in a wider right-hand panel instead (React portal from `QueueRow` into DOM nodes `QueueView` owns), and added an explicit header/description to the queue itself explaining what the screen is and who it's for - both driven directly by first-time-viewer confusion, not a guess about what needed fixing.
- **Follow-up UI pass**: split the detail panel into two separate columns (chat, technical trace) instead of stacking them, bottom-aligned the trace box, added a "Clinician view" badge next to both screens' titles (the app also renders patient-facing content inline - a preview card of what the patient would see - so the surrounding screen needs to say plainly whose perspective it is), moved the "why is everything flagged" banner to a footer so it stops shifting the row list, and made the detail panel collapsible with a close button. Found and fixed a real bug in the process: keying the detail panel's wrapping element by `selectedId` caused a portal-target ref race when switching directly between two already-open requests - the newly selected row's ref attached correctly, but the previously selected row's ref-cleanup fired afterward (React keeps the outgoing element mounted through its exit animation) and nulled the target back out, leaving the panel blank. Fixed by keying the wrapper by a constant instead, so switching between open requests updates content in place rather than remounting.
- **Deployed to Vercel and immediately hit a real one**: the very first live Confirm click failed with "unknown or expired actionId." Root cause: `lib/agent/state.ts`'s pending-action registry was a plain in-memory `Map`, which is exactly what the doc comment already warned about ("would NOT survive a cold serverless start") - `/api/agent/triage` and `/api/agent/confirm` don't reliably land on the same warm Vercel instance, so the Map that held the action from triage was simply absent by the time confirm ran. Fixed by making the action's own id a signed, self-describing token (HMAC'd, `ACTION_TOKEN_SECRET`) that decodes back to the full action with no shared storage needed at all - verified by reproducing the failure live, deploying the fix, and reproducing success on the same deployment. The in-memory Map is kept as a same-instance best-effort cache on top of that (so status checks like "already confirmed" still work when requests do land on the same instance), and draft-note undo keeps the original limitation unchanged (lower stakes: a failed undo just leaves the note queued, not a safety issue). This is a good concrete discussion example of "what changes before production" (item 3 above) actually surfacing in practice, not just as a theoretical caveat.
