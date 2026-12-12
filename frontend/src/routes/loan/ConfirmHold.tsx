import HoldButton from "@/components/kokonutui/hold-button";

/**
 * Kokonut hold-to-confirm for irreversible actions: nothing is sent until the
 * button has been held (pointer or Space/Enter) for the full duration.
 */
export function ConfirmHold({ label, holdingLabel, doneLabel, tone, disabled, onConfirm, holdMs = 1200 }: { label: string; holdingLabel: string; doneLabel: string; tone: "ink" | "oxblood"; disabled: boolean; onConfirm: () => void; holdMs?: number }) {
  return (
    <HoldButton variant={tone} disabled={disabled} holdDuration={holdMs} holdingLabel={holdingLabel} completeLabel={doneLabel} resetAfter={0} onHoldComplete={onConfirm} className="min-w-56">
      {label}
    </HoldButton>
  );
}
