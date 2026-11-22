import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, View } from 'react-native';
import { errorMessage } from '@/api/client';
import { useUploadDocument } from '@/api/hooks';
import { interact } from '@/lib/feedback';
import { DOC_LABEL } from '@/lib/status';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import type { DocumentType, UserDocument } from '@shared/api-types';
import { toast } from './Feedback';
import { Pill } from './Surface';
import { Text } from './Text';

/**
 * Photo is re-encoded on the device before upload: resized to at most 1800 px and saved as JPEG.
 * Re-encoding also strips EXIF metadata such as GPS location.
 */
async function prepare(uri: string): Promise<string> {
  const ctx = ImageManipulator.manipulate(uri);
  ctx.resize({ width: 1800, height: null });
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  return out.uri;
}

async function pick(source: 'camera' | 'library'): Promise<string | null> {
  const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    Alert.alert('Permission needed', `Allow ${source === 'camera' ? 'camera' : 'photo'} access in Settings to upload your documents.`, [
      { text: 'Not now', style: 'cancel' },
      { text: 'Open Settings', onPress: () => void Linking.openSettings() },
    ]);
    return null;
  }
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: 'images', quality: 0.9, allowsEditing: true };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  return res.canceled ? null : (res.assets[0]?.uri ?? null);
}

export function DocumentTile({ type, doc }: { type: DocumentType; doc?: UserDocument }) {
  const c = useTheme();
  const upload = useUploadDocument();
  const [preview, setPreview] = useState<string | null>(null);

  const start = () => {
    Alert.alert(DOC_LABEL[type], 'Make sure all four corners are visible and the text is readable.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Choose photo', onPress: () => void run('library') },
      { text: 'Take photo', onPress: () => void run('camera') },
    ]);
  };

  const run = async (source: 'camera' | 'library') => {
    try {
      const uri = await pick(source);
      if (!uri) return;
      const ready = await prepare(uri);
      setPreview(ready);
      await upload.mutateAsync({ type, uri: ready });
      interact('documentUploaded');
      toast('Document uploaded', 'success');
    } catch (err) {
      setPreview(null);
      interact('actionFailed');
      toast(errorMessage(err), 'error');
    }
  };

  const status = upload.isPending ? null : doc?.status;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${DOC_LABEL[type]}: ${status ? status.toLowerCase() : 'not uploaded'}. Tap to ${doc ? 'replace' : 'upload'}.`}
      onPress={start}
      disabled={upload.isPending || doc?.status === 'VERIFIED'}
      style={({ pressed }) => [styles.tile, { backgroundColor: c.surface, borderColor: doc?.status === 'REJECTED' ? c.danger : c.border, opacity: pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.thumb, { backgroundColor: c.surfaceSunken }]}>
        {preview ? <Image source={preview} style={StyleSheet.absoluteFill} contentFit="cover" /> : <Ionicons name={type.startsWith('DL') ? 'card-outline' : 'finger-print-outline'} size={26} color={c.textTertiary} />}
        {upload.isPending && (
          <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: c.overlay }]}>
            <ActivityIndicator color="#fff" />
          </View>
        )}
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text variant="bodyStrong">{DOC_LABEL[type]}</Text>
        {upload.isPending ? (
          <Text variant="small" tone="secondary">
            Uploading securely…
          </Text>
        ) : status === 'VERIFIED' ? (
          <Pill label="Verified" tone="success" icon="shield-checkmark" />
        ) : status === 'PENDING' ? (
          <Pill label="Uploaded · awaiting review" tone="info" />
        ) : status === 'REJECTED' ? (
          <>
            <Pill label="Re-upload needed" tone="danger" />
            {doc?.rejectionReason ? (
              <Text variant="caption" tone="danger">
                {doc.rejectionReason}
              </Text>
            ) : null}
          </>
        ) : (
          <Text variant="small" tone="accent" weight="semibold">
            Tap to upload
          </Text>
        )}
      </View>
      {doc?.status !== 'VERIFIED' && !upload.isPending && <Ionicons name={doc ? 'refresh' : 'cloud-upload-outline'} size={20} color={c.textTertiary} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1 },
  thumb: { width: 64, height: 48, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center' },
});
