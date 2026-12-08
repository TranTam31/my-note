// One icon from the prototype's set. Decorative: the button or link around it carries the label.
import { ICONS, type IconName } from './icons';

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      style={{ display: 'inline-block', flex: 'none', verticalAlign: 'middle' }}
    >
      {ICONS[name]}
    </svg>
  );
}
