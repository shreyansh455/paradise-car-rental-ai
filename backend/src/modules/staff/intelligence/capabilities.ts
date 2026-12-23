import { config } from '../../../config.ts';
import { one, query, type Db } from '../../../db/pool.ts';
import { audit } from '../../../lib/audit.ts';
import { AppError, conflict, notFound } from '../../../lib/errors.ts';
import type { AuthContext } from '../../../lib/http.ts';
import { getSettings } from '../../../lib/settings.ts';
import { scrubSensitiveText } from './memory.ts';
import { sanitizeCommandForEval } from './tool-registry.ts';
import type {
  AppCapability,
  AssistantLearningStats,
  AssistantRequestCategory,
  DevChangeRequest,
  DevChangeRequestStatus,
} from '../../../../../shared/api-types.ts';

/**
 * Paradise Intelligence 2.0:
 * - Dynamic Application Capability Registry (reflects real modules & live integration readiness).
 * - Universal 10-category Change Request Classifier.
 * - DB-backed, audited Development Change Request workflow (NEVER executes shell commands or
 *   silently edits production source files from the runtime server).
 * - Sanitized learning & evaluation store (never auto-modifies permissions or business rules).
 */

type DevCategory = DevChangeRequest['requestCategory'];

export async function getApplicationCapabilities(): Promise<AppCapability[]> {
  const settings = await getSettings();
  const hasRazorpay = config.paymentsEnabled;
  const hasSms = config.SMS_PROVIDER !== 'console';
  const hasEmail = config.EMAIL_PROVIDER !== 'console';
  const hasPush = Boolean(config.FCM_SERVICE_ACCOUNT_JSON);
  const hasClaude = config.claudeAssistant;
  const hasGps = config.GPS_PROVIDER !== 'none';

  return [
    {
      id: 'fleet',
      name: 'Fleet Management',
      group: 'fleet',
      supportStatus: 'live',
      summary: 'Manage physical vehicles, active/retired status, branches, parking, availability and maintenance.',
      apiRoutes: ['/v1/staff/fleet', '/v1/staff/fleet/search', '/v1/staff/vehicles', '/v1/staff/units/:id'],
      backendFiles: ['backend/src/modules/staff/fleet.ts', 'backend/src/modules/staff/routes.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Fleet.tsx', 'PARADISE-WEB/src/admin/pages/Car.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/(tabs)/fleet.tsx', 'PARADISE-ANDROID/src/app/admin/car/[id].tsx'],
      requiredPermissions: ['bookings:review', 'vehicles:manage'],
    },
    {
      id: 'vehicle_profiles',
      name: 'Universal Vehicle Profiles & Field Registry',
      group: 'fleet',
      supportStatus: 'live',
      summary: '50+ allowlisted fields (basic, IDs, odometer, legal, commercial, service, ops), optimistic concurrency, immutable history & undo.',
      apiRoutes: ['/v1/staff/vehicle-fields', '/v1/staff/units/:id/fields', '/v1/staff/units/:id/history', '/v1/staff/vehicle-changes/:changeId/undo'],
      backendFiles: ['backend/src/modules/staff/vehicle-registry.ts', 'backend/src/modules/staff/vehicle-profile.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Car.tsx', 'PARADISE-WEB/src/admin/forms.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/car/[id].tsx'],
      requiredPermissions: ['vehicles:manage'],
    },
    {
      id: 'vehicle_documents',
      name: 'Vehicle RC & Legal Expiry Alerts',
      group: 'fleet',
      supportStatus: 'live',
      summary: `Encrypted RC upload/view and configurable expiry alerts (insurance ${settings.alerts.insuranceAlertDays}d, PUC ${settings.alerts.pucAlertDays}d).`,
      apiRoutes: ['/v1/staff/units/:id/rc-document', '/v1/staff/fleet/alerts'],
      backendFiles: ['backend/src/modules/staff/vehicle-registry.ts', 'backend/src/modules/staff/routes.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Car.tsx', 'PARADISE-WEB/src/admin/pages/Fleet.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/car/[id].tsx'],
      requiredPermissions: ['vehicles:manage'],
      configurableSettings: ['alerts.insuranceAlertDays', 'alerts.pucAlertDays', 'alerts.fitnessAlertDays', 'alerts.roadTaxAlertDays', 'alerts.permitAlertDays'],
    },
    {
      id: 'odometer',
      name: 'Odometer Readings & Permanent Audit History',
      group: 'fleet',
      supportStatus: 'live',
      summary: 'Pickup/return/service readings with immutable DB trigger, decrease protection and admin-only corrections.',
      apiRoutes: ['/v1/staff/units/:id/fields', '/v1/staff/bookings/:id/odometer-correction'],
      backendFiles: ['backend/src/modules/staff/fleet-ops.ts', 'backend/src/modules/staff/vehicle-profile.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Car.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/car/[id].tsx'],
      requiredPermissions: ['vehicles:manage'],
    },
    {
      id: 'gps_tracking',
      name: 'GPS Tracking & Route History',
      group: 'fleet',
      supportStatus: hasGps ? 'partial' : 'external_provider',
      providerReady: hasGps,
      summary: `Live tracking provider: ${config.GPS_PROVIDER}. Never invents coordinates.`,
      apiRoutes: ['/v1/staff/tracking/fleet', '/v1/staff/tracking/units/:id/history'],
      backendFiles: ['backend/src/modules/tracking/service.ts', 'backend/src/modules/tracking/providers.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Tracking.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/(tabs)/live.tsx'],
      requiredPermissions: ['tracking:view', 'tracking:history'],
      note: config.GPS_PROVIDER === 'simulated' ? 'Currently running SIMULATED test GPS until Pinpoint API is connected.' : undefined,
    },
    {
      id: 'bookings',
      name: 'Bookings, DL Viewer & Flexible Handover',
      group: 'bookings',
      supportStatus: 'live',
      summary: 'Online & walk-in bookings, review/approve/reject, full-screen DL verification, flexible handover (no 3h wait), return, and overlap exclusion constraint.',
      apiRoutes: ['/v1/bookings', '/v1/staff/bookings', '/v1/staff/bookings/:id/approve', '/v1/staff/bookings/:id/reject', '/v1/staff/bookings/:id/start', '/v1/staff/bookings/:id/complete'],
      backendFiles: ['backend/src/modules/bookings/service.ts', 'backend/src/modules/bookings/routes.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Bookings.tsx', 'PARADISE-WEB/src/pages/Booking.tsx', 'PARADISE-WEB/src/admin/components/DocumentLightbox.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/(tabs)/bookings.tsx', 'PARADISE-ANDROID/src/app/staff/booking/[id].tsx'],
      requiredPermissions: ['bookings:review', 'bookings:manage'],
      configurableSettings: ['reviewWindowMinutes', 'paymentWindowMinutes', 'turnaroundMinutes', 'minLeadMinutes', 'maxRentalDays'],
      note: 'Payment is blocked by the backend until a booking is approved by staff. Fixed 3-hour handover restriction has been removed while keeping document/payment checks intact.',
    },
    {
      id: 'coupons',
      name: 'Smart Coupons & Discounts',
      group: 'finance',
      supportStatus: 'live',
      summary: 'Percentage/fixed/add-on coupons scoped to all cars, selected vehicles, categories, or branches with usage caps, reservation safety & analytics.',
      apiRoutes: ['/v1/coupons/validate', '/v1/staff/coupons', '/v1/staff/coupons/analytics', '/v1/staff/coupons/:id/status'],
      backendFiles: ['backend/src/modules/coupons/service.ts', 'backend/src/modules/coupons/routes.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Coupons.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/coupons.tsx'],
      requiredPermissions: ['bookings:review', 'pricing:manage'],
    },
    {
      id: 'app_updates',
      name: 'OTA App Updates & Rollback Tracking',
      group: 'platform',
      supportStatus: 'live',
      summary: 'Expo EAS Update staging/production metadata, runtime compatibility checks, customer update check screen & Super Admin rollback tracking.',
      apiRoutes: ['/v1/staff/app-updates', '/v1/staff/app-updates/:id/rollback'],
      backendFiles: ['backend/src/modules/staff/app-updates.ts', 'backend/src/modules/staff/routes.ts'],
      webFiles: [],
      androidFiles: ['PARADISE-ANDROID/src/lib/updates.tsx', 'PARADISE-ANDROID/src/app/updates.tsx', 'PARADISE-ANDROID/src/app/admin/updates.tsx'],
      requiredPermissions: ['bookings:review'],
      note: 'JS/UI changes ship OTA; native modules, permissions, or manifest changes (including Google Assistant App Actions XML) require a new APK.',
    },
    {
      id: 'pricing',
      name: 'Pricing & Dynamic / Temporary Rules',
      group: 'finance',
      supportStatus: 'live',
      summary: 'Base, weekend, seasonal, early-bird, last-minute, duration discounts, and date-bounded vehicle/category overrides.',
      apiRoutes: ['/v1/quotes', '/v1/staff/pricing-events', '/v1/staff/settings'],
      backendFiles: ['backend/src/modules/pricing/service.ts', 'backend/src/modules/pricing/engine.ts'],
      webFiles: ['PARADISE-WEB/src/admin/forms.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/car/[id].tsx'],
      requiredPermissions: ['pricing:manage'],
      configurableSettings: ['pricing.weekendEnabled', 'pricing.weekendMultiplierBp', 'pricing.earlyBirdEnabled', 'pricing.durationEnabled'],
    },
    {
      id: 'customers_verification',
      name: 'Customers & Document Verification',
      group: 'users',
      supportStatus: 'live',
      summary: 'Encrypted DL/Aadhaar upload, staff review & verification, customer history.',
      apiRoutes: ['/v1/me', '/v1/staff/documents/:id/file'],
      backendFiles: ['backend/src/modules/documents/service.ts', 'backend/src/modules/users/routes.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Bookings.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/documents.tsx'],
      requiredPermissions: ['documents:view'],
      configurableSettings: ['requireAadhaar'],
    },
    {
      id: 'payments_refunds',
      name: 'Payments, Deposits & Refund Approval',
      group: 'finance',
      supportStatus: hasRazorpay ? 'live' : 'partial',
      providerReady: hasRazorpay,
      summary: 'Demo/offline payments live; admin-only refund approval queue active.',
      apiRoutes: ['/v1/staff/refund-requests', '/v1/staff/refund-requests/:id/approve', '/v1/staff/refund-requests/:id/reject'],
      backendFiles: ['backend/src/modules/payments/service.ts', 'backend/src/modules/refunds/service.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Refunds.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/refunds.tsx'],
      requiredPermissions: ['payments:refund'],
      note: hasRazorpay ? undefined : 'Razorpay live keys not configured; running test/offline payments.',
    },
    {
      id: 'revenue_analytics',
      name: 'Revenue, Expenses & Analytics',
      group: 'finance',
      supportStatus: 'live',
      summary: 'PostgreSQL-computed earned rental revenue, refunds, maintenance/other expenses, net earnings & utilization.',
      apiRoutes: ['/v1/staff/analytics', '/v1/staff/reports/revenue', '/v1/staff/expenses'],
      backendFiles: ['backend/src/modules/staff/analytics.ts', 'backend/src/modules/staff/fleet.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Analytics.tsx', 'PARADISE-WEB/src/admin/pages/Dashboard.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/insights.tsx'],
      requiredPermissions: ['reports:view'],
    },
    {
      id: 'service_maintenance',
      name: 'Service & Maintenance Tracking',
      group: 'fleet',
      supportStatus: 'live',
      summary: `Service records, receipts, voiding, maintenance blocks, and alerts (${settings.alerts.serviceAlertKm} km / ${settings.alerts.serviceAlertDays}d).`,
      apiRoutes: ['/v1/staff/services', '/v1/staff/units/:id/services', '/v1/staff/units/:id/blocks'],
      backendFiles: ['backend/src/modules/staff/fleet.ts', 'backend/src/modules/staff/fleet-ops.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/Services.tsx', 'PARADISE-WEB/src/admin/pages/Car.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/services.tsx'],
      requiredPermissions: ['vehicles:manage'],
      configurableSettings: ['alerts.serviceAlertDays', 'alerts.serviceAlertKm'],
    },
    {
      id: 'notifications',
      name: 'Notifications (In-App / Push / SMS / Email / WhatsApp)',
      group: 'integrations',
      supportStatus: hasPush || hasSms || hasEmail ? 'partial' : 'external_provider',
      providerReady: hasPush && hasSms && hasEmail,
      summary: 'In-app notifications live. External channels depend on configured credentials.',
      apiRoutes: ['/v1/me/notifications'],
      backendFiles: ['backend/src/modules/notifications/service.ts', 'backend/src/integrations/fcm.ts', 'backend/src/integrations/messaging.ts'],
      webFiles: ['PARADISE-WEB/src/admin/NotificationBanner.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/lib/push.ts', 'PARADISE-ANDROID/src/app/notifications.tsx'],
      requiredPermissions: ['bookings:review'],
      configurableSettings: ['alerts.bookingConfirmationWhatsapp'],
      note: `SMS: ${hasSms ? 'live' : 'console only'} · Email: ${hasEmail ? 'live' : 'console only'} · FCM Push: ${hasPush ? 'live' : 'not configured'} · WhatsApp: provider not integrated yet.`,
    },
    {
      id: 'ui_web_android',
      name: 'Website, Admin Dashboard & Android UI',
      group: 'platform',
      supportStatus: 'dev_required',
      summary: 'Homepage, admin dashboard graphs, and Android screens require code changes via the Change Request workflow.',
      apiRoutes: ['/v1/staff/assistant/change-requests'],
      backendFiles: ['backend/src/modules/staff/intelligence/capabilities.ts'],
      webFiles: ['PARADISE-WEB/src/pages/Home.tsx', 'PARADISE-WEB/src/admin/pages/Dashboard.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/(tabs)/index.tsx', 'PARADISE-ANDROID/src/app/(tabs)/explore.tsx'],
      requiredPermissions: ['vehicles:manage'],
    },
    {
      id: 'auth_roles',
      name: 'Authentication, Roles & Security',
      group: 'users',
      supportStatus: 'live',
      summary: 'Two-step staff sign-in, Argon2id passwords, HttpOnly web cookies, RBAC permissions and audit log.',
      apiRoutes: ['/v1/auth/staff/login', '/v1/auth/staff/2fa/verify'],
      backendFiles: ['backend/src/modules/auth/routes.ts', 'backend/src/modules/auth/staff-two-factor.ts', 'backend/src/lib/http.ts'],
      webFiles: ['PARADISE-WEB/src/admin/pages/SignIn.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/(auth)/staff-sign-in.tsx'],
      requiredPermissions: ['users:manage'],
      note: 'Any auth or permission change is HIGH risk and requires Admin approval in the development workflow.',
    },
    {
      id: 'ai_assistant',
      name: 'Paradise Intelligence 2.0 (Hinglish AI)',
      group: 'ai',
      supportStatus: 'live',
      providerReady: hasClaude,
      summary: `Hinglish-first assistant with cross-device persistent conversation memory, history search/continue/delete, 70/20/10 eval dataset, change-request queue and ${hasClaude ? 'Claude tool-runner' : 'built-in NLU fallback'}.`,
      apiRoutes: ['/v1/staff/assistant', '/v1/staff/assistant/conversations', '/v1/staff/assistant/conversations/:id', '/v1/staff/assistant/capabilities', '/v1/staff/assistant/preferences', '/v1/staff/assistant/memories', '/v1/staff/assistant/change-requests', '/v1/staff/assistant/learning'],
      backendFiles: ['backend/src/modules/staff/assistant.ts', 'backend/src/modules/staff/assistant-claude.ts', 'backend/src/modules/staff/intelligence/memory.ts', 'backend/src/modules/staff/intelligence/capabilities.ts'],
      webFiles: ['PARADISE-WEB/src/admin/assistant/Assistant.tsx'],
      androidFiles: ['PARADISE-ANDROID/src/app/admin/assistant.tsx'],
      requiredPermissions: ['bookings:review'],
      note: hasClaude ? undefined : 'ANTHROPIC_API_KEY not set in backend/.env; using built-in Hinglish intelligence engine.',
    },
  ];
}

// ------------------------------------------------------------------ 10-category universal classifier

export function classifyRequest(raw: string): AssistantRequestCategory {
  const t = raw.toLowerCase();

  // Question / read-only guard for common Hinglish/Hindi/English lookup phrases so read queries like
  // "Kal ki kamai kitni hui?", "Creta ki field change history dikhao", "Insurance kitne din pehle alert deti hai?",
  // "Maintenance mein kaunsi car hai?", or "CG 07 AB 1234 search karo" never falsely classify as mutations.
  const isPureLookup =
    /(history|histri|audit\s+log|update\s+log|change\s+history|field\s+change|rekard|record\s+dikhao|check\s+karo|check\s+kro|search\s+karo|search\s+kro|sarch\s+kro|dhoondho|dhundo|filter\s+karo|part\s+change\s+huya|khali\s+h\s+kya|available\s+hai\?|kitne\s+din\s+pehle|kya\s+set\s+hai|kitna\s+set\s+hai|kaunse?\s+fields?|kya\s+kya\s+feild|deti\s+hai|kaunsi\s+car|kis\s+car\s+par|connected\s+h\s+kya|connected\s+hai|settings?\s+dikhao|minutes\s+batao)/i.test(
      t,
    ) ||
    (/^(?:show|list|find|search|check|get|which|what|when|who|how\s+many|are\s+there|is\s+(?!weekend|mahine|hafte|saal|car|gaadi|gadi|booking|trip))/i.test(t.trim()) &&
      !/(add|fix|enable|disable|grant|bypass|ignore|drop|delete|increase|decrease|reduce|raise|lower|set|put|update|retire)/i.test(t));

  // Multi-step dev task (both web + android or multiple engineering verbs)
  if (/(android|app|एंड्रॉयड).*(website|web|वेबसाइट)|(website|web|वेबसाइट).*(android|app|एंड्रॉयड)/i.test(t) && /(add|change|improve|banao|karo|fix|design|update|जोड़ो|बनाओ)/i.test(t)) {
    return 'MULTI_STEP_DEV_TASK';
  }
  // Bug fix / not working
  if (/(\bbug\b|\bcrash\b|\berror\b|not\s+working|nahi\s+aa\s+rha|nahi\s+aa\s+raha|nahi\s+chal|\bbroken\b|issue\s+fix|fix\s+kar|fix\s+kro|theek\s+kar|notifikeshan\s+nahi)/i.test(t)) {
    return 'BUG_FIX';
  }
  // External integration request
  if (/(whatsapp|razorpay|pinpoint|\bfcm\b|msg91|twilio|firebase|webhook|sms\s+provider|integration)/i.test(t) && /(bhejna|connect|integrate|add|enable|setup|banao|chahiye|alert)/i.test(t) && !/connected\s+h(?:ai)?\b|live\s+hai|status\s+check/i.test(t)) {
    return 'INTEGRATION_REQUEST';
  }
  // UI / UX / Design change (word-bounded \bui\b / \bux\b so "hui" never matches!)
  if (/(homepage|home\s+page|hompej|\bdesign\b|\bui\b|\bux\b|premium\s+look|primiyam\s+luk|\btheme\b|color\s+scheme|\blayout\b|\bredesign\b|look\s+do|look\s+improve|graph\s+add|chart\s+add|ग्राफ\s+जोड़ो|dashboard\s+pe|dashboard\s+par|chart\s+to\s+the\s+admin)/i.test(t)) {
    return 'UI_UX_CHANGE';
  }
  // Workflow / business-rule modification
  if (/(jab\s+tak.*tab\s+tak|flow\s+(?:thoda\s+)?change|process\s+simplify|\bworkflow\b|enable\s+mat\s+karna|disable\s+kar\s+do|booking\s+process|document.*approve.*payment)/i.test(t)) {
    return 'WORKFLOW_MODIFICATION';
  }
  // New feature request
  if (/(naya\s+feature|new\s+feature|option\s+add|filters?\s+add|feature\s+add|feature\s+banao|report\s+feature|assistant\s+ko\s+.*samajhna|ai\s+ko\s+.*improve|automatic\s+reminder)/i.test(t)) {
    return 'NEW_FEATURE_REQUEST';
  }

  if (isPureLookup) {
    return 'INFORMATION_REQUEST';
  }

  // Explicit multi-action / imperative fleet operations win over read words in trailing clauses (e.g. M-01)
  if (/(servicing\s+mein\s+daal|सर्विसिंग\s+में\s+डाल|service\s+daal\s+do|available\s+krdo|available\s+kar\s*do)/i.test(t)) {
    return 'FLEET_OPERATION';
  }
  // Runtime configuration change (alert days, windows, thresholds, cancellation policy)
  if (/(din\s+pehle\s+alert|days?\s+before\s+alert|alert\s+(?:days|threshold)|gst\s+rate|cancellation\s+policy|review\s+window|payment\s+window|turnaround|require\s+aadhaar)/i.test(t) && !/(kya|kitna|kitne|check|show|batao|btao|dikhao|what|\?)\s*$/i.test(t.trim())) {
    return 'CONFIGURATION_CHANGE';
  }
  // Fleet operation (maintenance, service, status, booking ops)
  if (/(maintenance|servicing\s+mein|service\s+record\s+add|booking\s+ke\s+liye\s+available\s+mat|\binactive\b|\bretire\b|available\s+mat\s+rakhna)/i.test(t) && !/(history|histri|expense|repair|kab\s+hai|kaunsi|dikhao|batao|btao|\?)/i.test(t)) {
    return 'FLEET_OPERATION';
  }
  // Database update (word-bounded so "kam" never matches "kamayi" and "add" never hijacks reads)
  if (
    /(\bkaro\b|\bkar\s+do\b|\bkardo\b|\bkrdo\b|\bkro\b|\bupdate\b|\bchange\b|\bset\b|\bbadha\b|\bbada\s+do\b|\bbadhao\b|\bkam\b|\bundo\b|\brestore\b|\brevert\b|add\s+expense|daal\s+do|\bincrease\b|\bdecrease\b|\breduce\b|\braise\b|\blower\b|\bedit\b|\bmodify\b|\bdelete\b|बढ़ा\s+दो|बदल\s+दो|कर\s+दो|डाल\s+दो)/i.test(t) &&
    !/(kya|kyu|kyun|kaise|kitna|kitni|kitne|dikhao|dikao|batao|btao|dhundo|dhoondho|search|filter|check\s+kro|check\s+karo|दिखाओ|बताओ|खोजो|ढूँढो|\?)\s*$/i.test(t.trim())
  ) {
    return 'DATABASE_UPDATE';
  }
  return 'INFORMATION_REQUEST';
}

export function isDevChangeCategory(cat: AssistantRequestCategory): cat is DevCategory {
  return ['NEW_FEATURE_REQUEST', 'UI_UX_CHANGE', 'BUG_FIX', 'WORKFLOW_MODIFICATION', 'INTEGRATION_REQUEST', 'MULTI_STEP_DEV_TASK'].includes(cat);
}

// ------------------------------------------------------------------ structured dev change-request planner

export async function buildDevChangePlan(command: string, category: DevCategory) {
  const caps = await getApplicationCapabilities();
  const t = command.toLowerCase();

  const matched = caps.filter((c) => {
    if (/whatsapp|sms|email|notification|reminder|alert/i.test(t) && c.id === 'notifications') return true;
    if (/dashboard|graph|chart|earning|analytics|report/i.test(t) && (c.id === 'revenue_analytics' || c.id === 'ui_web_android')) return true;
    if (/homepage|home\s+page|design|premium|ui|ux|android|website|filter/i.test(t) && c.id === 'ui_web_android') return true;
    if (/booking|flow|payment\s+option|document/i.test(t) && (c.id === 'bookings' || c.id === 'customers_verification')) return true;
    if (/gps|tracking|map|pinpoint/i.test(t) && c.id === 'gps_tracking') return true;
    if (/auth|login|password|role|permission|security/i.test(t) && c.id === 'auth_roles') return true;
    if (/assistant|hinglish|ai\b/i.test(t) && c.id === 'ai_assistant') return true;
    if (/fleet|car|vehicle|odometer|insurance|service/i.test(t) && c.id === 'fleet') return true;
    return false;
  });

  const picked = matched.length ? matched : [caps.find((c) => c.id === 'ui_web_android')!];
  const affectedModules = [...new Set(picked.map((c) => c.id))];
  const affectedFiles = [
    ...new Set(
      picked.flatMap((c) => [
        ...c.backendFiles,
        ...(/android|app/i.test(t) || !/only\s+web|sirf\s+web/i.test(t) ? c.androidFiles : []),
        ...(/web|website|homepage|dashboard|admin/i.test(t) || !/only\s+android|sirf\s+android/i.test(t) ? c.webFiles : []),
      ]),
    ),
  ].slice(0, 12);

  const highRisk =
    affectedModules.includes('auth_roles') ||
    affectedModules.includes('payments_refunds') ||
    /delete|refund|permission|role|auth|security|production|deploy|bulk/i.test(t);
  const riskLevel: DevChangeRequest['riskLevel'] = highRisk ? 'HIGH' : category === 'BUG_FIX' || category === 'UI_UX_CHANGE' ? 'MODERATE' : 'MODERATE';

  const verificationChecks = ['cd backend && npm run typecheck && npm test'];
  if (affectedFiles.some((f) => f.startsWith('PARADISE-WEB/'))) verificationChecks.push('cd PARADISE-WEB && npm run build');
  if (affectedFiles.some((f) => f.startsWith('PARADISE-ANDROID/'))) verificationChecks.push('cd PARADISE-ANDROID && npx tsc --noEmit && npx expo lint && TZ=America/Los_Angeles npx jest');

  const dependencies: string[] = [];
  if (/whatsapp/i.test(t)) dependencies.push('External WhatsApp Business API provider credentials (e.g. Meta Cloud API / MSG91)');
  if (/razorpay/i.test(t)) dependencies.push('Live Razorpay API keys in backend/.env');
  if (/pinpoint|gps/i.test(t)) dependencies.push('Pinpoint GPS API credentials');
  if (/push|notification/i.test(t) && !config.FCM_SERVICE_ACCOUNT_JSON) dependencies.push('Firebase FCM service account JSON & google-services.json');

  const title = scrubSensitiveText(command).replace(/\s+/g, ' ').trim().slice(0, 120);
  const summary =
    category === 'WORKFLOW_MODIFICATION' && /document.*approve.*payment/i.test(t)
      ? 'Note: Payment is ALREADY blocked in backend until staff approves the booking (verifying documents). Plan covers verifying/hardening the UI lock on Web & Android.'
      : `Structured ${category.replace(/_/g, ' ').toLowerCase()} plan affecting ${affectedModules.join(', ')}.`;

  const implementationPlan = [
    `Inspect current implementation across ${affectedFiles.slice(0, 4).join(', ')}${affectedFiles.length > 4 ? '…' : ''}.`,
    'Confirm git rollback point and avoid touching unrelated modules.',
    dependencies.length ? `Verify external prerequisites: ${dependencies.join('; ')}.` : 'Apply minimal, backward-compatible code changes following project boundaries.',
    `Run checks: ${verificationChecks.join(' · ')}.`,
    'Verify behavior in browser/device and record outcome in DEVELOPMENT-LOGS/SESSION_LOG.md.',
  ];

  return {
    title,
    summary,
    affectedModules,
    affectedFiles,
    implementationPlan,
    dependencies,
    verificationChecks,
    riskLevel,
    rollbackNote: 'Tracked via git; revert the change-set commit if verification fails.',
  };
}

function toChangeRequest(r: {
  id: string;
  admin_id: string;
  conversation_id: string | null;
  request_category: DevCategory;
  title: string;
  original_command: string;
  summary: string;
  affected_modules: string[];
  affected_files: string[];
  implementation_plan: string[];
  dependencies: string[];
  verification_checks: string[];
  risk_level: 'LOW' | 'MODERATE' | 'HIGH';
  status: DevChangeRequestStatus;
  rollback_note: string | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
  updated_at: Date;
}): DevChangeRequest {
  return {
    id: r.id,
    adminId: r.admin_id,
    conversationId: r.conversation_id,
    requestCategory: r.request_category,
    title: r.title,
    originalCommand: r.original_command,
    summary: r.summary,
    affectedModules: r.affected_modules ?? [],
    affectedFiles: r.affected_files ?? [],
    implementationPlan: r.implementation_plan ?? [],
    dependencies: r.dependencies ?? [],
    verificationChecks: r.verification_checks ?? [],
    riskLevel: r.risk_level,
    status: r.status,
    rollbackNote: r.rollback_note,
    decisionNote: r.decision_note,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export async function createChangeRequest(
  db: Db,
  auth: AuthContext,
  command: string,
  category: DevCategory,
  conversationId: string | null,
  ip: string,
): Promise<DevChangeRequest> {
  const plan = await buildDevChangePlan(command, category);
  const row = await one<Parameters<typeof toChangeRequest>[0]>(
    db,
    `INSERT INTO assistant_change_requests
       (admin_id, conversation_id, request_category, title, original_command, summary,
        affected_modules, affected_files, implementation_plan, dependencies, verification_checks,
        risk_level, status, rollback_note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'AWAITING_APPROVAL',$13)
     RETURNING *`,
    [
      auth.userId,
      conversationId,
      category,
      plan.title,
      scrubSensitiveText(command).slice(0, 1000),
      plan.summary,
      JSON.stringify(plan.affectedModules),
      JSON.stringify(plan.affectedFiles),
      JSON.stringify(plan.implementationPlan),
      JSON.stringify(plan.dependencies),
      JSON.stringify(plan.verificationChecks),
      plan.riskLevel,
      plan.rollbackNote,
    ],
  );
  await audit(db, {
    actor: auth,
    action: 'assistant.change_request_created',
    entityType: 'change_request',
    entityId: row!.id,
    after: { category, riskLevel: plan.riskLevel, modules: plan.affectedModules },
    ip,
  });
  return toChangeRequest(row!);
}

export async function listChangeRequests(db: Db, auth: AuthContext, status?: DevChangeRequestStatus): Promise<DevChangeRequest[]> {
  const isAdmin = auth.role === 'ADMIN';
  const rows = await query<Parameters<typeof toChangeRequest>[0]>(
    db,
    `SELECT * FROM assistant_change_requests
      WHERE ($1::boolean OR admin_id = $2)
        AND ($3::text IS NULL OR status = $3)
      ORDER BY created_at DESC LIMIT 50`,
    [isAdmin, auth.userId, status ?? null],
  );
  return rows.map(toChangeRequest);
}

export async function decideChangeRequest(
  db: Db,
  auth: AuthContext,
  id: string,
  decision: 'approve' | 'cancel' | 'rollback',
  note: string | null,
  ip: string,
): Promise<DevChangeRequest> {
  const cur = await one<Parameters<typeof toChangeRequest>[0]>(db, `SELECT * FROM assistant_change_requests WHERE id = $1 FOR UPDATE`, [id]);
  if (!cur) throw notFound('Change request');
  if (auth.role !== 'ADMIN' && cur.admin_id !== auth.userId) throw new AppError(403, 'FORBIDDEN', 'Only an admin or the requester can decide this change request.');
  if (decision === 'approve' && cur.risk_level === 'HIGH' && auth.role !== 'ADMIN') {
    throw new AppError(403, 'ADMIN_ONLY', 'HIGH-risk change requests require Admin approval.');
  }
  if (decision === 'approve' && cur.status !== 'AWAITING_APPROVAL') {
    throw conflict('INVALID_STATUS', 'Only waiting requests can be approved.');
  }
  if (decision === 'rollback' && !['APPROVED', 'IN_PROGRESS', 'VERIFIED'].includes(cur.status)) {
    throw conflict('INVALID_STATUS', 'Only approved or completed requests can be rolled back.');
  }
  const nextStatus: DevChangeRequestStatus = decision === 'approve' ? 'APPROVED' : decision === 'rollback' ? 'ROLLED_BACK' : 'CANCELLED';
  const updated = await one<Parameters<typeof toChangeRequest>[0]>(
    db,
    `UPDATE assistant_change_requests
        SET status = $2, decision_note = $3, decided_by = $4, decided_at = now(), updated_at = now()
      WHERE id = $1 RETURNING *`,
    [id, nextStatus, note?.slice(0, 500) ?? null, auth.userId],
  );
  await audit(db, {
    actor: auth,
    action: `assistant.change_request_${decision}`,
    entityType: 'change_request',
    entityId: id,
    before: { status: cur.status },
    after: { status: nextStatus, note },
    ip,
  });
  return toChangeRequest(updated!);
}

// ------------------------------------------------------------------ protected learning & evaluation store

export async function recordLearningExample(
  db: Db,
  entry: {
    command: string;
    language: 'hinglish' | 'en' | 'hi';
    classifiedCategory: AssistantRequestCategory;
    detectedIntent?: string;
    resolvedEntity?: string;
    selectedTool?: string;
    executionStatus: 'ANSWERED' | 'PROPOSED' | 'EXECUTED' | 'BLOCKED' | 'FAILED' | 'CLARIFIED';
    clarificationNeeded?: boolean;
  },
): Promise<void> {
  try {
    const clean = sanitizeCommandForEval(scrubSensitiveText(entry.command));
    await db.query(
      `INSERT INTO assistant_learning_examples
         (sanitized_command, language, classified_category, detected_intent, resolved_entity, selected_tool, execution_status, clarification_needed)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        clean,
        entry.language,
        entry.classifiedCategory,
        entry.detectedIntent ?? null,
        entry.resolvedEntity?.slice(0, 120) ?? null,
        entry.selectedTool?.slice(0, 80) ?? null,
        entry.executionStatus,
        Boolean(entry.clarificationNeeded),
      ],
    );
  } catch {
    // Non-blocking: learning capture must never break an operational response.
  }
}

export async function getLearningStats(db: Db): Promise<AssistantLearningStats> {
  const [counts, cats, recent] = await Promise.all([
    query<{ language: 'hinglish' | 'en' | 'hi'; n: number; clar: number }>(
      db,
      `SELECT language, count(*)::int AS n, count(*) FILTER (WHERE clarification_needed)::int AS clar
         FROM assistant_learning_examples GROUP BY language`,
    ),
    query<{ classified_category: string; n: number }>(
      db,
      `SELECT classified_category, count(*)::int AS n FROM assistant_learning_examples GROUP BY classified_category`,
    ),
    query<{
      id: string; sanitized_command: string; language: 'hinglish' | 'en' | 'hi'; classified_category: string;
      detected_intent: string | null; selected_tool: string | null; execution_status: string;
      user_correction: string | null; clarification_needed: boolean; created_at: Date;
    }>(
      db,
      `SELECT id::text AS id, sanitized_command, language, classified_category, detected_intent, selected_tool,
              execution_status, user_correction, clarification_needed, created_at
         FROM assistant_learning_examples ORDER BY id DESC LIMIT 30`,
    ),
  ]);
  const byLanguage = { hinglish: 0, en: 0, hi: 0 };
  let total = 0;
  let clarificationCount = 0;
  for (const r of counts) {
    byLanguage[r.language] = r.n;
    total += r.n;
    clarificationCount += r.clar;
  }
  const byCategory: Record<string, number> = {};
  for (const c of cats) byCategory[c.classified_category] = c.n;
  return {
    total,
    byLanguage,
    byCategory,
    clarificationCount,
    recent: recent.map((r) => ({
      id: r.id,
      sanitizedCommand: r.sanitized_command,
      language: r.language,
      classifiedCategory: r.classified_category,
      detectedIntent: r.detected_intent,
      selectedTool: r.selected_tool,
      executionStatus: r.execution_status,
      userCorrection: r.user_correction,
      clarificationNeeded: r.clarification_needed,
      createdAt: r.created_at.toISOString(),
    })),
  };
}
