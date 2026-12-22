import { Redirect } from 'expo-router';

// Paradise Assistant is restricted to Admin and Staff. Redirect any direct customer link home.
export default function Assistant() {
  return <Redirect href="/(tabs)" />;
}
