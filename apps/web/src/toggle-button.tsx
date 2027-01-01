import type { ReactNode } from 'react';

export interface ToggleButtonProps {
  /** Constant accessible name for the toggle button. Never change this based on pressed state. */
  label: string;
  pressed: boolean;
  onToggle: () => void;
  icon?: ReactNode;
  /** When true, renders only the icon visually and exposes `label` via `aria-label`. */
  iconOnly?: boolean;
  id?: string;
  className?: string;
  title?: string;
  disabled?: boolean;
  'data-testid'?: string;
}

export function ToggleButton({
  label,
  pressed,
  onToggle,
  icon,
  iconOnly = false,
  id,
  className,
  title,
  disabled = false,
  'data-testid': testId,
}: ToggleButtonProps) {
  return (
    <button
      type="button"
      id={id}
      data-testid={testId}
      aria-pressed={pressed}
      aria-label={iconOnly ? label : undefined}
      title={title}
      disabled={disabled}
      onClick={onToggle}
      className={className}
    >
      {icon}
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}
