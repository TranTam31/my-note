// Text buttons from the prototype: outlined (default), text-only, primary and danger.
import type { ButtonHTMLAttributes } from 'react';
import { Icon } from '../icon/Icon';
import type { IconName } from '../icon/icons';
import styles from './Button.module.css';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'outline' | 'text' | 'primary' | 'danger';
  size?: 'normal' | 'small';
  icon?: IconName;
}

export function Button({
  variant = 'outline',
  size = 'normal',
  icon,
  className,
  children,
  ...rest
}: ButtonProps) {
  const classes = [
    styles.button,
    variant === 'outline' ? '' : styles[variant],
    size === 'small' ? styles.small : '',
    className ?? '',
  ];
  return (
    <button type="button" {...rest} className={classes.filter(Boolean).join(' ')}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </button>
  );
}
