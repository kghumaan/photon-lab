/**
 * A small "who is this screen for" label. Exists because the app also
 * renders content from the patient's point of view inline (the "what the
 * patient would see" preview card in the chat) - without an explicit marker
 * on the surrounding screen, it's easy to mistake one for the other.
 */
export function ClinicianViewBadge({ label = "Clinician view" }: { label?: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-navy/8 px-2 py-0.5 text-[0.625rem] font-semibold uppercase text-navy"
      style={{ letterSpacing: "0.05em" }}
    >
      {label}
    </span>
  );
}
