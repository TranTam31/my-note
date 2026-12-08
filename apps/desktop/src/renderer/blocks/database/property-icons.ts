// The icon for each property type, beside property names (design/ui-prototype.html: table
// headers and record properties).
import type { PropertyType } from '@mynote/model';
import type { IconName } from '../../ui/icon/icons';

export const PROPERTY_ICONS: Record<PropertyType, IconName> = {
  title: 'text',
  text: 'text',
  number: 'text',
  select: 'status',
  multiSelect: 'tags',
  status: 'status',
  date: 'cal',
  checkbox: 'checkbox',
  url: 'link',
};
