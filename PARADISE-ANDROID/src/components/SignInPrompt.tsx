import { View } from 'react-native';
import { requireSignIn } from '@/auth/flow';
import type { IconName } from './Button';
import { EmptyState } from './Feedback';

export function SignInPrompt({ icon, title, body, returnTo }: { icon: IconName; title: string; body: string; returnTo?: string }) {
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <EmptyState icon={icon} title={title} body={body} action="Sign in" onAction={() => requireSignIn(returnTo)} />
    </View>
  );
}
