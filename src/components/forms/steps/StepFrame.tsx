import { useId, type FormEvent, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import { formCopy } from "@/content/forms";

type StepFrameProps = {
  title: string;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onBack?: () => void;
  /** Continue stays disabled until the step validates. */
  canContinue: boolean;
  /** While Continue is disabled: what is still missing, shown beside it and tied to it. */
  missing?: readonly string[];
  submitLabel?: string;
  loading?: boolean;
  children: ReactNode;
};

/** One brief step: its heading, its fields, and Back and Continue. Back never loses data. */
export default function StepFrame({
  title,
  onSubmit,
  onBack,
  canContinue,
  missing = [],
  submitLabel = formCopy.continue,
  loading = false,
  children,
}: StepFrameProps) {
  const missingId = useId();
  const showMissing = !canContinue && missing.length > 0;
  return (
    <form onSubmit={onSubmit} noValidate className="relative grid gap-6">
      <h2 data-step-heading tabIndex={-1} className="type-h3 outline-none">
        {title}
      </h2>
      {children}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
        {onBack ? (
          <Button type="button" variant="secondary" onClick={onBack}>
            {formCopy.back}
          </Button>
        ) : null}
        <Button
          type="submit"
          disabled={!canContinue}
          loading={loading}
          aria-describedby={showMissing ? missingId : undefined}
        >
          {submitLabel}
        </Button>
        {showMissing ? (
          <p id={missingId} className="type-small text-body">
            {missing.join(" ")}
          </p>
        ) : null}
      </div>
    </form>
  );
}
