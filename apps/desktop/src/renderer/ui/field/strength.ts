// Password strength for the meter under new passwords (design/ui-prototype.html). A hint only:
// the one rule the lock enforces is the minimum length.

/** How strong a new password looks: 0 (empty) to 3, with a word for it. */
export function passwordStrength(password: string): { level: 0 | 1 | 2 | 3; label: string } {
  if (!password) return { level: 0, label: '' };
  if ([...password].length < 8) return { level: 1, label: 'Too short' };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  const level = (1 + ([...password].length >= 12 ? 1 : 0) + (kinds >= 3 ? 1 : 0)) as 1 | 2 | 3;
  return { level, label: ['', 'Weak', 'Fair', 'Strong'][level]! };
}
