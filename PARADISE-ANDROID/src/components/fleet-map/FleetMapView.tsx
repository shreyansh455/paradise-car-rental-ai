import { forwardRef, useCallback, useImperativeHandle, useRef, type ComponentType, type Ref } from 'react';
import { StyleSheet } from 'react-native';
import WebViewBase from 'react-native-webview';
import type { AndroidWebViewProps, WebViewMessageEvent } from 'react-native-webview/lib/WebViewTypes';
import { FLEET_MAP_HTML } from './mapHtml.generated';

/**
 * The fleet map: MapLibre bundled into the app (map-src/, built by `npm run build:map`) running in a WebView.
 * The page only draws what this component sends (positions the app already fetched from the Paradise API) and
 * reports taps; it holds no session, cannot navigate anywhere, and loads no script from the internet, only tiles.
 */

export type MapStyle = 'auto' | 'dark' | 'light' | 'streets';

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  label: string;
  heading: number | null;
  moving: boolean;
  connection: 'ONLINE' | 'OFFLINE' | 'NO_SIGNAL' | 'NO_TRACKER';
}

export type MapCommand =
  | { type: 'vehicles'; pins: MapPin[]; selected: string | null; fit: boolean }
  | { type: 'select'; id: string | null; fly: boolean; zoom?: number }
  | { type: 'fit' }
  | { type: 'history'; lines: [number, number][][]; marks: { kind: 'start' | 'end' | 'stop'; lng: number; lat: number }[] }
  | { type: 'focus'; points: [number, number][] }
  | { type: 'theme'; theme: 'dark' | 'light' }
  | { type: 'style'; style: MapStyle }
  | { type: 'bottom'; bottom: number; top?: number };

export interface FleetMapHandle {
  send: (cmd: MapCommand) => void;
}

const ORIGIN = 'https://paradise-map.local/';

// The package types merge the iOS, Android and Windows props into one impossible type; this app is Android-only.
interface WebViewHandle {
  injectJavaScript: (script: string) => void;
  reload: () => void;
}
const WebView = WebViewBase as unknown as ComponentType<AndroidWebViewProps & { ref?: Ref<WebViewHandle> }>;

/** Commands whose latest value is the map's state: replayed when the page (re)starts. */
const STATE_COMMANDS = ['vehicles', 'history', 'select', 'focus'] as const;

export const FleetMapView = forwardRef<
  FleetMapHandle,
  {
    theme: 'dark' | 'light';
    style: MapStyle;
    bottom: number;
    /** Height of the app's header over the map; routes and cars are framed below it. */
    top?: number;
    reduceMotion?: boolean;
    onSelect: (id: string) => void;
    onTap?: () => void;
    onReady?: () => void;
    /** Map tiles or style failing (true) or loading again (false). */
    onTrouble?: (bad: boolean) => void;
  }
>(function FleetMapView({ theme, style, bottom, top = 110, reduceMotion = false, onSelect, onTap, onReady, onTrouble }, ref) {
  const web = useRef<WebViewHandle>(null);
  const booted = useRef(false);
  const firstBoot = useRef(true);
  // One-off camera moves sent before the page is up ('fit').
  const pending = useRef<MapCommand[]>([]);
  // The latest of each state command, so a restarted page (after Android kills the renderer) shows the same thing.
  const last = useRef(new Map<MapCommand['type'], MapCommand>());
  // The current settings (not the ones from the first render), used whenever the page starts.
  const current = useRef({ theme, bottom, top, style, reduceMotion });
  current.current = { theme, bottom, top, style, reduceMotion };

  const inject = useCallback((msg: object) => {
    web.current?.injectJavaScript(`window.__paradise && window.__paradise(${JSON.stringify(msg)});true;`);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      send: (cmd) => {
        if ((STATE_COMMANDS as readonly string[]).includes(cmd.type)) {
          last.current.set(cmd.type, cmd);
          // A new route replaces the chosen trip.
          if (cmd.type === 'history') last.current.delete('focus');
        }
        if (!booted.current) {
          if (cmd.type === 'fit') pending.current = [cmd];
          return;
        }
        inject(cmd);
      },
    }),
    [inject],
  );

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let m: { type?: string; id?: string; message?: string };
      try {
        m = JSON.parse(e.nativeEvent.data);
      } catch {
        return;
      }
      if (m.type === 'boot') {
        booted.current = true;
        const restart = !firstBoot.current;
        firstBoot.current = false;
        inject({ type: 'init', ...current.current });
        for (const t of ['vehicles', 'history', 'focus', 'select'] as const) {
          const cmd = last.current.get(t);
          if (!cmd) continue;
          // After a restart, put the chosen car back without flying around again.
          inject(restart && cmd.type === 'select' ? { ...cmd, fly: false } : cmd);
        }
        pending.current.splice(0).forEach(inject);
      } else if (m.type === 'ready') onReady?.();
      else if (m.type === 'select' && typeof m.id === 'string') onSelect(m.id);
      else if (m.type === 'tap') onTap?.();
      else if (m.type === 'error') onTrouble?.(true);
      else if (m.type === 'recovered') onTrouble?.(false);
    },
    [inject, onSelect, onTap, onReady, onTrouble],
  );

  return (
    <WebView
      ref={web}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme === 'dark' ? '#0f0f12' : '#f1ede5' }]}
      source={{ html: FLEET_MAP_HTML, baseUrl: ORIGIN }}
      originWhitelist={['https://paradise-map.local*', 'about:*']}
      // Nothing inside the map may open another page.
      onShouldStartLoadWithRequest={(r: { url: string }) => r.url === ORIGIN || r.url === 'about:blank'}
      setSupportMultipleWindows={false}
      javaScriptEnabled
      domStorageEnabled={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      mixedContentMode="never"
      overScrollMode="never"
      androidLayerType="hardware"
      cacheEnabled
      webviewDebuggingEnabled={__DEV__}
      onMessage={onMessage}
      onRenderProcessGone={() => {
        booted.current = false;
        web.current?.reload();
      }}
      accessibilityLabel="Fleet map"
    />
  );
});
