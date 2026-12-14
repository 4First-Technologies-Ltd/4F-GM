// Fallback for using MaterialIcons on Android and web.

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SymbolWeight } from 'expo-symbols';
import { ComponentProps } from 'react';
import { OpaqueColorValue, type StyleProp, type TextStyle } from 'react-native';

type IconSymbolName = keyof typeof MAPPING;

const MAPPING = {
  'house.fill': 'home',
  'paperplane.fill': 'send',
  'chevron.left.forwardslash.chevron.right': 'code',
  'chevron.right': 'chevron-right',
  'chevron.left': 'chevron-left',
  'bell.fill': 'notifications',
  'clock.fill': 'history',
  'clock': 'access-time',
  'gearshape.fill': 'settings',
  'wifi': 'wifi',
  'arrow.clockwise': 'refresh',
  'arrow.triangle.2.circlepath': 'swap-horiz',
  'arrow.right': 'arrow-forward',
  'arrow.left': 'arrow-back',
  'checkmark.circle.fill': 'check-circle',
  'checkmark.circle': 'check-circle-outline',
  'flame.fill': 'local-fire-department',
  'magnifyingglass': 'search',
  'wrench.and.screwdriver.fill': 'build',
  'creditcard.fill': 'credit-card',
  'cube.box.fill': 'inventory-2',
  'doc.text.fill': 'receipt-long',
  'lightbulb.fill': 'lightbulb',
  'chart.line.uptrend.xyaxis': 'trending-up',
  'chart.bar.fill': 'bar-chart',
  'location.fill': 'location-on',
  'xmark.circle.fill': 'cancel',
  'plus': 'add',
  'minus': 'remove',
  'thermometer.medium': 'thermostat',
  'shield.fill': 'security',
  'person.fill': 'person',
  'envelope.fill': 'email',
  'lock.fill': 'lock',
  'eye.fill': 'visibility',
  'eye.slash.fill': 'visibility-off',
  'cart.fill': 'shopping-cart',
  'shippingbox.fill': 'local-shipping',
  'mappin': 'location-on',
  'map': 'map',
  'tag.fill': 'local-offer',
  'storefront.fill': 'storefront',
  'line.3.horizontal': 'menu',
  'list.bullet': 'format-list-bulleted',
  'phone.fill': 'phone',
  'doc.fill': 'insert-drive-file',
  'building.2.fill': 'business',
  'hourglass': 'hourglass-empty',
  'tray.fill': 'inbox',
  'chevron.down': 'expand-more',
  'trash.fill': 'delete',
  'arrow.triangle.turn.up.right.diamond.fill': 'directions',
  'bicycle': 'two-wheeler',
  'star.fill': 'star',
  'bookmark.fill': 'bookmark',
  'camera.fill': 'photo-camera',
  'bookmark': 'bookmark-border',
} as const satisfies Record<string, ComponentProps<typeof MaterialIcons>['name']>;

export function IconSymbol({
  name,
  size = 24,
  color,
  style,
}: {
  name: IconSymbolName;
  size?: number;
  color: string | OpaqueColorValue;
  style?: StyleProp<TextStyle>;
  weight?: SymbolWeight;
}) {
  return <MaterialIcons color={color} size={size} name={MAPPING[name]} style={style} />;
}
