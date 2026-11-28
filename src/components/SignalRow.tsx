import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Signal, SIGNAL_META } from '../types';
import { theme } from '../theme';
import { deviceZone, fmtTimeZ, zoneOf, zoneShort, dayKeyInZone } from '../engine/tz';
import { SourceBadge, ConfidenceBar, Badge } from './ui';
import { isSampleSignal } from '../data/demoSeed';

export function SignalRow({
  signal,
  onPress,
  compact,
}: {
  signal: Signal;
  onPress?: () => void;
  compact?: boolean;
}) {
  const meta = SIGNAL_META[signal.type];
  const inferred = signal.source === 'inferred';
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        inferred && styles.rowInferred,
        pressed && onPress ? { opacity: 0.8 } : null,
      ]}
    >
      <View style={[styles.iconWrap, { borderColor: meta.color + '55' }]}>
        <Text style={styles.icon}>{meta.icon}</Text>
      </View>
      <View style={styles.body}>
        <View style={styles.topLine}>
          <Text style={styles.time}>
            {(() => {
              const z = zoneOf(signal);
              const base =
                signal.endTime && signal.endTime - signal.timestamp > 60000
                  ? `${fmtTimeZ(signal.timestamp, z)} – ${fmtTimeZ(signal.endTime, z)}${
                      dayKeyInZone(signal.endTime, z) !== dayKeyInZone(signal.timestamp, z)
                        ? ' (overnight)'
                        : ''
                    }`
                  : fmtTimeZ(signal.timestamp, z);
              return signal.tz && signal.tz !== deviceZone()
                ? `${base} ${zoneShort(signal.timestamp, z)}`
                : base;
            })()}
          </Text>
          <SourceBadge inferred={inferred} />
          {isSampleSignal(signal) ? <Badge label="SAMPLE" color={theme.textDim} /> : null}
          {signal.timeBasis === 'saved' ? <Badge label="SAVE TIME" color={theme.inferred} /> : null}
        </View>
        <Text style={styles.title} numberOfLines={compact ? 1 : 2}>
          {signal.title}
        </Text>
        {signal.timeBasis === 'saved' ? (
          <Text style={styles.place}>Time shown is when the file was saved to this phone, not when it was taken.</Text>
        ) : null}
        {signal.place ? (
          <Text style={styles.place}>📍 {signal.place}</Text>
        ) : null}
        {signal.detail && !compact ? (
          <Text style={styles.detail} numberOfLines={inferred ? undefined : 2}>
            {signal.detail}
          </Text>
        ) : null}
        {!compact ? (
          <View style={styles.confWrap}>
            <ConfidenceBar value={signal.confidence} inferred={inferred} />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    gap: 10,
  },
  rowInferred: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: theme.inferred + '66',
    backgroundColor: theme.inferred + '0D',
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: theme.bgSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  icon: { fontSize: 16 },
  body: { flex: 1, gap: 3 },
  topLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    columnGap: 6,
    rowGap: 4,
  },
  time: { color: theme.textFaint, fontSize: 11, fontWeight: '700', letterSpacing: 0.5, flexShrink: 1 },
  title: { color: theme.text, fontSize: 14, fontWeight: '600', lineHeight: 19 },
  place: { color: theme.textDim, fontSize: 12 },
  detail: { color: theme.textDim, fontSize: 12, lineHeight: 17 },
  confWrap: { marginTop: 4, flexDirection: 'row' },
});
