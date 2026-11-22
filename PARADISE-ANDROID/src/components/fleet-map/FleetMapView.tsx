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
  | { type: 'bottom'; bottom: number };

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

export const FleetMapView = forwardRef<
  FleetMapHandle,
  { theme: 'dark' | 'light'; bottom: number; onSelect: (id: string) => void; onTap?: () => void; onReady?: () => void; onError?: (message: string) => void }
>(function FleetMapView({ theme, bottom, onSelect, onTap, onReady, onError }, ref) {
  const web = useRef<WebViewHandle>(null);
  const booted = useRef(false);
  const queue = useRef<MapCommand[]>([]);
  const initial = useRef({ theme, bottom });

  const inject = useCallback((msg: object) => {
    web.current?.injectJavaScript(`window.__paradise && window.__paradise(${JSON.stringify(msg)});true;`);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      send: (cmd) => {
        if (!booted.current) {
          // Keep only the latest of each kind until the page is up.
          queue.current = [...queue.current.filter((q) => q.type !== cmd.type || cmd.type === 'history'), cmd];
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
        inject({ type: 'init', theme: initial.current.theme, bottom: initial.current.bottom });
        queue.current.splice(0).forEach(inject);
      } else if (m.type === 'ready') onReady?.();
      else if (m.type === 'select' && typeof m.id === 'string') onSelect(m.id);
      else if (m.type === 'tap') onTap?.();
      else if (m.type === 'error' && m.message) onError?.(m.message);
    },
    [inject, onSelect, onTap, onReady, onError],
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
