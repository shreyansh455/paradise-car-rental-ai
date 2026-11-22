import { useIsFocused } from 'expo-router';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useReduceMotion } from '@/lib/accessibility';
import { useTheme } from '@/theme/ThemeProvider';

/*
 * The fleet film (the owner's Thar clip) as a living background for sign-in, sign-up, Home, Profile and the admin panel.
 * The clip is blurred and colour-graded once, when it is made (brand/backdrop/make_backdrop.sh), so the phone only
 * plays a small 720p H.264 loop on its video chip: no live blur. A wash in the screen's own background colour sits on
 * top (stronger at the top, where the greeting and titles are, and at the bottom, by the tab bar and buttons), so text
 * and controls keep their contrast in both themes.
 *
 * Tabs share one film: their layout draws it once, behind the tab screens (inside the tab bar's blur target, which
 * measured far cheaper than outside it), so switching tabs never reloads it (see
 * app/(tabs)/_layout.tsx and app/admin/(tabs)/_layout.tsx; those screens use <Screen backdrop="shared">).
 * It plays (and holds a decoder) only while `active` (default: while its screen is in front); otherwise the player is
 * emptied, which frees the decoder. The still frame is always underneath and the video fades in on its first frame, so
 * a (re)start never flashes black. Reduce motion shows the still frame. Muted; never takes audio focus.
 */

const FILM = require('../../assets/brand/drive-loop.mp4');
const STILL = require('../../assets/brand/drive-still.jpg');

const alpha = (hex: string, a: number) =>
  `${hex.slice(0, 7)}${Math.round(a * 255)
    .toString(16)
    .padStart(2, '0')}`;

export function DriveBackdrop({ active, loaded }: { active?: boolean; /** Keep the film loaded (paused) while false-`active`, so switching back resumes instantly. */ loaded?: boolean }) {
  const c = useTheme();
  const reduce = useReduceMotion();
  const focused = useIsFocused();
  const playing = (active ?? focused) && !reduce;
  // Loading the film again costs a decoder start in the middle of a tab switch (measured: ~31 ms frames on Pixel 4a);
  // tab layouts keep it loaded and only pause it on tabs that don't show it.
  const keep = (loaded ?? playing) && !reduce;
  const player = useVideoPlayer(keep ? FILM : null, (p) => {
    p.loop = true;
    p.muted = true;
    p.audioMixingMode = 'mixWithOthers';
  });
  const shown = useSharedValue(0);
  // Hidden again whenever it stops, so the next start fades in over the still frame.
  const [wasPlaying, setWasPlaying] = useState(playing);
  if (wasPlaying !== playing) {
    setWasPlaying(playing);
    if (!playing && !keep) shown.set(0);
  }
  useEffect(() => {
    if (!playing) {
      player.pause();
      return;
    }
    player.play();
    // The film loads asynchronously after the source switches back: start it once it is ready.
    // (Also the fade's fallback, in case the first-frame event does not come after a source change.)
    let reveal: ReturnType<typeof setTimeout> | undefined;
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status !== 'readyToPlay') return;
      player.play();
      reveal = setTimeout(() => shown.set(withTiming(1, { duration: 260 })), 180);
    });
    return () => {
      sub.remove();
      if (reveal) clearTimeout(reveal);
    };
  }, [playing, player, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  const stillStyle = useAnimatedStyle(() => ({ opacity: shown.value >= 1 ? 0 : 1 }));

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} importantForAccessibility="no-hide-descendants">
      {/* The still frame: shown until the film's first frame, then hidden (zero opacity is not drawn at all), so the
          phone doesn't paint a full-screen picture under the playing film on every frame. */}
      <Animated.View style={[StyleSheet.absoluteFill, stillStyle]}>
        <Image source={STILL} style={StyleSheet.absoluteFill} contentFit="cover" />
      </Animated.View>
      {reduce ? null : (
        <Animated.View style={[StyleSheet.absoluteFill, fade]}>
          <VideoView
            player={player}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            nativeControls={false}
            surfaceType="textureView"
            useExoShutter={false}
            onFirstFrameRender={() => shown.set(withTiming(1, { duration: 260 }))}
          />
        </Animated.View>
      )}
      <LinearGradient
        colors={
          c.scheme === 'light'
            ? [alpha(c.bg, 0.94), alpha(c.bg, 0.84), alpha(c.bg, 0.78), alpha(c.bg, 0.86), alpha(c.bg, 0.97)]
            : [alpha(c.bg, 0.84), alpha(c.bg, 0.6), alpha(c.bg, 0.5), alpha(c.bg, 0.7), alpha(c.bg, 0.93)]
        }
        locations={[0, 0.22, 0.5, 0.78, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
