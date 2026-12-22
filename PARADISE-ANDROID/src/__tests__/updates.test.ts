jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));
jest.mock('expo-updates', () => ({
  isEnabled: false,
  runtimeVersion: '1.0.0',
  channel: 'staging',
  updateId: null,
  isEmbeddedLaunch: true,
  checkForUpdateAsync: jest.fn(),
  fetchUpdateAsync: jest.fn(),
  reloadAsync: jest.fn(),
}));
jest.mock('expo-router', () => ({ usePathname: () => '/' }));
jest.mock('@expo/vector-icons/Ionicons', () => () => null);

import { isSensitiveFlow } from '../lib/updates';

describe('OTA update safety guards', () => {
  it('blocks disruptive update prompts during active booking, payment and handover flows', () => {
    expect(isSensitiveFlow('/book/swift-01')).toBe(true);
    expect(isSensitiveFlow('/booking/1234')).toBe(true);
    expect(isSensitiveFlow('/staff/booking/abc')).toBe(true);
    expect(isSensitiveFlow('/staff/new')).toBe(true);
    expect(isSensitiveFlow('/checkout')).toBe(true);
    expect(isSensitiveFlow('/payment-result')).toBe(true);
  });

  it('allows non-blocking update notices on safe browsing and admin screens', () => {
    expect(isSensitiveFlow('/')).toBe(false);
    expect(isSensitiveFlow('/(tabs)')).toBe(false);
    expect(isSensitiveFlow('/admin/updates')).toBe(false);
    expect(isSensitiveFlow('/admin/coupons')).toBe(false);
    expect(isSensitiveFlow(null)).toBe(false);
  });
});
