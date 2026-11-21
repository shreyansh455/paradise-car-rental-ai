import { Image, type ImageStyle } from 'expo-image';
import type { StyleProp } from 'react-native';
import { API_URL } from '@/api/client';
import { useSession } from '@/auth/session';

/** An image served by a staff-only API path (condition photos, receipts): sent with the signed-in staff token. */
export function AuthImage({ path, style }: { path: string; style?: StyleProp<ImageStyle> }) {
  const token = useSession((s) => s.accessToken);
  return <Image source={{ uri: `${API_URL}${path}`, headers: token ? { Authorization: `Bearer ${token}` } : undefined }} style={style} contentFit="cover" transition={150} cachePolicy="memory" />;
}
