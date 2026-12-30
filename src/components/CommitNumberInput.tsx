import { useEffect, useState } from 'react';

interface CommitNumberInputProps {
  value: number;
  onCommit: (next: number) => void;
  min?: number;
  max?: number;
  /** Value used when the field is left empty / invalid. Defaults to the current value. */
  fallback?: number;
  step?: number | 'any';
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Number input that lets the user type freely ("3" → "30" → "300") and only clamps + commits
 * when they leave the field or press Enter. Controlled inputs that clamp on every keystroke
 * rewrite partial input (typing "20" becomes "5" then "50") — this avoids that.
 */
export function CommitNumberInput({
  value,
  onCommit,
  min = -Infinity,
  max = Infinity,
  fallback,
  step = 1,
  className = '',
  ariaLabel,
  disabled,
}: CommitNumberInputProps) {
  const [raw, setRaw] = useState(String(value));

  // Keep the field in sync when the stored value changes elsewhere (e.g. a "+10" button).
  useEffect(() => {
    setRaw(String(value));
  }, [value]);

  const commit = () => {
    const trimmed = raw.trim();
    const parsed = Number(trimmed);
    let next: number;
    if (trimmed === '' || !Number.isFinite(parsed)) {
      next = fallback ?? value;
    } else {
      next = Math.min(max, Math.max(min, parsed));
      if (step !== 'any') next = Math.round(next);
    }
    if (next !== value) onCommit(next);
    setRaw(String(next));
  };

  return (
    <input
      type="number"
      inputMode="decimal"
      step={step}
      value={raw}
      aria-label={ariaLabel}
      disabled={disabled}
      onChange={(e) => setRaw(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
}
