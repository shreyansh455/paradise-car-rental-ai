import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Alert, Linking } from 'react-native';
import type { PickedFile } from '@/api/hooks';

/**
 * Takes or chooses a photo for upload (vehicle condition, receipts). The image is re-encoded on the phone:
 * resized to at most 1800 px wide and saved as JPEG, which also strips EXIF data such as GPS location.
 */
export async function pickPhoto(source: 'camera' | 'library', name = 'photo'): Promise<PickedFile | null> {
  const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    Alert.alert('Permission needed', `Allow ${source === 'camera' ? 'camera' : 'photo'} access in Settings to add photos.`, [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open Settings', onPress: () => void Linking.openSettings() },
    ]);
    return null;
  }
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: 'images', quality: 0.9 };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  const uri = res.canceled ? null : res.assets[0]?.uri;
  if (!uri) return null;
  const ctx = ImageManipulator.manipulate(uri);
  ctx.resize({ width: 1800, height: null });
  const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  return { uri: out.uri, name: `${name}-${Date.now()}.jpg`, type: 'image/jpeg' };
}

/** Asks camera or gallery, then picks. */
export function choosePhoto(title: string, name?: string): Promise<PickedFile | null> {
  return new Promise((resolve) => {
    Alert.alert(title, undefined, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      { text: 'Choose photo', onPress: () => void pickPhoto('library', name).then(resolve, () => resolve(null)) },
      { text: 'Take photo', onPress: () => void pickPhoto('camera', name).then(resolve, () => resolve(null)) },
    ]);
  });
}
