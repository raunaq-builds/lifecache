import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { theme, radius } from '../theme';

export function Badge({
  label,
  color,
  filled,
}: {
  label: string;
  color: string;
  filled?: boolean;
}) {
  return (
    <View
      style={[
        styles.badge,
        filled
          ? { backgroundColor: color }
          : { borderColor: color, borderWidth: 1 },
      ]}
    >
      <Text style={[styles.badgeText, { color: filled ? '#071018' : color }]}>
        {label}
      </Text>
    </View>
  );
}

export function SourceBadge({ inferred }: { inferred: boolean }) {
  return inferred ? (
    <Badge label="INFERRED" color={theme.inferred} />
  ) : (
    <Badge label="EVIDENCE" color={theme.evidence} />
  );
}

export function ConfidenceBar({ value, inferred }: { value: number; inferred?: boolean }) {
  const pct = Math.round(value * 100);
  const color =
    value >= 0.85 ? theme.evidence : value >= 0.6 ? theme.warn : theme.bad;
  return (
    <View style={styles.confRow}>
      <View style={styles.confTrack}>
        <View
          style={[styles.confFill, { width: `${pct}%`, backgroundColor: color }]}
        />
      </View>
      <Text style={[styles.confText, { color }]}>
        {inferred ? 'inf ' : 'src '}
        {pct}%
      </Text>
    </View>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return <Text style={styles.sectionLabel}>{children}</Text>;
}

export function Chip({
  label,
  active,
  onPress,
  color,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
  color?: string;
}) {
  const c = color ?? theme.accent;
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.chip,
        active
          ? { backgroundColor: c, borderColor: c }
          : { borderColor: theme.border },
      ]}
    >
      <Text
        style={[styles.chipText, { color: active ? '#071018' : theme.textDim }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Card({
  children,
  style,
  onPress,
}: {
  children: React.ReactNode;
  style?: object;
  onPress?: () => void;
}) {
  const inner = <View style={[styles.card, style]}>{children}</View>;
  if (onPress)
    return (
      <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
        {inner}
      </Pressable>
    );
  return inner;
}

const styles = StyleSheet.create({
  badge: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
    alignSelf: 'flex-start',
  },
  badgeText: { fontSize: 9, fontWeight: '800', letterSpacing: 1.2 },
  confRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  confTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: theme.borderSoft,
    overflow: 'hidden',
  },
  confFill: { height: 4, borderRadius: 2 },
  confText: { fontSize: 11, fontWeight: '700', width: 38, textAlign: 'right' },
  sectionLabel: {
    color: theme.textFaint,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginRight: 8,
    marginBottom: 8,
  },
  chipText: { fontSize: 13, fontWeight: '600' },
  card: {
    backgroundColor: theme.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: theme.borderSoft,
    padding: 14,
  },
});
