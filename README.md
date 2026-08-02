# Photon Agent: Refill Triage

An AI-assisted refill-triage agent built on top of the [Photon Health](https://www.photon.health) Clinical API. A clinician picks one of a handful of seeded test patients plus a medication to request a refill for, and the agent runs it through a live sequence of checks against Photon's sandbox (patient lookup, medication catalog match, medication history, allergy check, drug/allergy interaction screen, and refill-eligibility) before gating on a one-click Confirm/Decline from the clinician; nothing is ever auto-sent. The default view is a batch refill queue (a clinic processes refills in batches, not one at a time); a secondary "New request" flow handles a single one-off request.

On confirm, the app attempts a real Photon `createPrescription` write. Since this app authenticates with an M2M (machine-to-machine) sandbox token that Photon only grants read/screen scopes to (not `write:prescription`, which requires a real provider login), that write is expected to fail and falls back to a clearly-labeled simulated send rather than claiming a fake success.

**Live demo**: [photon-lab-dun.vercel.app](https://photon-lab-dun.vercel.app)

**Discussion prep** (assumptions, product tradeoffs, technical approach, feedback for the Photon team, and a running log of live findings from actually building this): see [NOTES.md](./NOTES.md).

## Running it locally

1. Copy `.env.local.example` to `.env.local` and fill in `PHOTON_CLIENT_ID` / `PHOTON_CLIENT_SECRET` / `PHOTON_ORG_ID` from your own Photon sandbox (Neutron) org's dashboard at [app.neutron.health](https://app.neutron.health) (Settings → API Keys).
2. `npm install`
3. `npm run seed:sandbox` to seed the sandbox with test patients.
4. `npm run dev`, then open [http://localhost:3000](http://localhost:3000).
