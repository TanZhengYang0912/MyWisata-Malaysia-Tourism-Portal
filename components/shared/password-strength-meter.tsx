import { getPasswordStrength } from "@/lib/auth/password-policy";

type PasswordStrengthMeterProps = {
  password: string;
  labels: {
    label: string;
    empty: string;
    weak: string;
    medium: string;
    strong: string;
  };
};

export function PasswordStrengthMeter({ password, labels }: PasswordStrengthMeterProps) {
  const strength = getPasswordStrength(password);
  const value = strength.segments;
  const valueText = labels[strength.level];

  return (
    <div className="mt-2 flex items-center gap-3" role="meter" aria-label={labels.label} aria-valuemin={0} aria-valuemax={3} aria-valuenow={value} aria-valuetext={valueText}>
      <div className="flex flex-1 gap-1.5" aria-hidden="true">
        {[1, 2, 3].map((segment) => (
          <span key={segment} className={`h-1 flex-1 rounded-full ${segment <= value ? "bg-primary" : "bg-muted"}`} />
        ))}
      </div>
      <span className="min-w-14 text-right text-xs text-muted-foreground" aria-hidden="true">{valueText}</span>
    </div>
  );
}
