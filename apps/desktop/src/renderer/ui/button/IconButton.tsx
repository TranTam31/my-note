// A square button that shows only an icon. The label is required: it is the accessible name and
// the tooltip.
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Icon } from '../icon/Icon';
import type { IconName } from '../icon/icons';
import styles from './Button.module.css';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: IconName;
  label: string;
  size?: 'normal' | 'small';
  /** Shown as the tooltip instead of the label, e.g. with a keyboard shortcut. */
  title?: string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, size = 'normal', title, className, ...rest },
  ref,
) {
  const classes = [styles.iconButton, size === 'small' ? styles.iconSmall : '', className ?? ''];
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={title ?? label}
      {...rest}
      className={classes.filter(Boolean).join(' ')}
    >
      <Icon name={icon} size={size === 'small' ? 14 : 16} />
    </button>
  );
});
