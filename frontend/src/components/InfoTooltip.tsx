import { HelpCircle } from "lucide-react";

interface InfoTooltipProps {
  text: string;
  label?: string;
}

export function InfoTooltip({ text, label = "More info" }: InfoTooltipProps) {
  return (
    <span className="tooltip-wrap">
      <button
        type="button"
        className="tooltip-trigger"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
      >
        <HelpCircle size={15} />
      </button>
      <span className="tooltip-bubble" role="tooltip">
        {text}
      </span>
    </span>
  );
}
