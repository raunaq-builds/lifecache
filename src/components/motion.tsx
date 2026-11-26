import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  ViewStyle,
  StyleProp,
} from 'react-native';

let cachedReduce: boolean | null = null;
const listeners = new Set<(v: boolean) => void>();
let watcherStarted = false;

function startWatcher() {
  if (watcherStarted) return;
  watcherStarted = true;
  AccessibilityInfo.isReduceMotionEnabled().then((v) => {
    cachedReduce = v;
    listeners.forEach((fn) => fn(v));
  });
  AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => {
    cachedReduce = v;
    listeners.forEach((fn) => fn(v));
  });
}

/** Honors the OS reduced-motion setting; animations become instant. */
export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(cachedReduce ?? false);
  useEffect(() => {
    startWatcher();
    if (cachedReduce != null) setReduce(cachedReduce);
    listeners.add(setReduce);
    return () => {
      listeners.delete(setReduce);
    };
  }, []);
  return reduce;
}

/** Gentle fade + rise on mount. `delay` enables simple stagger. */
export function FadeIn({
  children,
  delay = 0,
  distance = 14,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduce = useReducedMotion();
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) {
      anim.setValue(1);
      return;
    }
    Animated.timing(anim, {
      toValue: 1,
      duration: 420,
      delay,
      useNativeDriver: true,
    }).start();
  }, [anim, delay, reduce]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: anim,
          transform: [
            {
              translateY: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [distance, 0],
              }),
            },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** Pressable with a soft 0.97 press settle instead of an opacity flash. */
export function PressableSoft({
  onPress,
  style,
  children,
  accessibilityLabel,
}: {
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  accessibilityLabel?: string;
}) {
  const reduce = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const settle = (to: number) => {
    if (reduce) return;
    Animated.spring(scale, {
      toValue: to,
      useNativeDriver: true,
      speed: 40,
      bounciness: 6,
    }).start();
  };
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      onPressIn={() => settle(0.97)}
      onPressOut={() => settle(1)}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>
        {children}
      </Animated.View>
    </Pressable>
  );
}
