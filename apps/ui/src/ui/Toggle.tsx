/** A themed on/off pill, used where a checkbox would be. */
export function Toggle({ label, on, onChange, help, disabled }: { label: string; on: boolean; onChange: (on: boolean) => void; help?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} data-tip={help} disabled={disabled}
      className={`toggle${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <span className="knob" aria-hidden />{label}
    </button>
  );
}
