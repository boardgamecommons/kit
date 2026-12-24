export function Switch({ id, label, on, busy, onChange }: { id: string; label: string; on: boolean; busy?: boolean; onChange(on: boolean): void }) {
  return (
    <div className="settings-toggle">
      <span className="settings-toggle-label" id={`${id}-label`}>{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={`${id}-label`} disabled={busy} className="toggle-switch" data-testid={id} onClick={() => onChange(!on)}>
        <span className="toggle-track" aria-hidden="true"><span className="toggle-thumb" /></span>
      </button>
    </div>
  );
}
