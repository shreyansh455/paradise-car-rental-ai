import { formatRupees, istDate } from '../../lib/format.ts';
import type {
  VehicleExpiryAlert,
  VehicleFieldDefinition,
  VehicleFieldGroup,
  VehicleFieldRisk,
  VehicleFieldScope,
  VehicleFieldType,
} from '../../../../shared/api-types.ts';

/**
 * Single source of truth for every vehicle-model and physical-car field in Paradise Car Rental.
 *
 * Security model:
 * - Only keys listed here can be read/updated by the universal update tool or AI assistant.
 * - DB column names live strictly in this backend registry; LLM output can never specify SQL columns.
 * - Each field declares its validation, unit, RBAC requirement, risk level, and multilingual aliases.
 */

export interface FieldSpec extends VehicleFieldDefinition {
  /** Exact SQL column name in `vehicles` (scope='vehicle') or `vehicle_units` (scope='unit'). */
  column: string;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  nullable?: boolean;
  /** Optional normalization (e.g. uppercase registration plate / VIN). */
  normalize?: (value: unknown) => unknown;
  /** Optional custom validation returning an error message or null when valid. */
  validate?: (value: unknown) => string | null;
}

/** Configurable Indian registration-number pattern (standard state plates + BH series). */
export const INDIAN_REG_PATTERN = (() => {
  const custom = process.env.INDIAN_REG_REGEX?.trim();
  if (custom) {
    try {
      return new RegExp(custom, 'i');
    } catch {
      // fall through to safe default
    }
  }
  return /^(?:[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{1,4}|\d{2}\s?BH\s?\d{4}\s?[A-HJ-NP-Z]{1,2})$/;
})();

export const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;
export const CHASSIS_ENGINE_PATTERN = /^[A-Z0-9][A-Z0-9\-\/]{4,29}$/;

export const VEHICLE_CATEGORIES = ['Hatchback', 'Sedan', 'SUV', 'Luxury'] as const;
export const FUEL_TYPES = ['Petrol', 'Diesel', 'Electric', 'CNG'] as const;
export const TRANSMISSIONS = ['Manual', 'Automatic'] as const;
export const RC_STATUSES = ['ACTIVE', 'PENDING', 'EXPIRED', 'SUSPENDED'] as const;
export const UNIT_STATUSES = ['ACTIVE', 'RETIRED'] as const;

export function normalizeRegistration(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Format compact Indian plate e.g. CG08AB1234 -> CG 08 AB 1234
  const std = /^([A-Z]{2})\s?(\d{1,2})\s?([A-Z]{0,3})\s?(\d{1,4})$/.exec(cleaned);
  if (std) return [std[1], std[2], std[3], std[4]].filter(Boolean).join(' ');
  const bh = /^(\d{2})\s?(BH)\s?(\d{4})\s?([A-Z]{1,2})$/.exec(cleaned);
  if (bh) return `${bh[1]} ${bh[2]} ${bh[3]} ${bh[4]}`;
  return cleaned;
}

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, जनवरी: 1,
  feb: 2, february: 2, फरवरी: 2, फ़रवरी: 2,
  mar: 3, march: 3, मार्च: 3,
  apr: 4, april: 4, अप्रैल: 4,
  may: 5, मई: 5,
  jun: 6, june: 6, जून: 6,
  jul: 7, july: 7, जुलाई: 7,
  aug: 8, august: 8, अगस्त: 8,
  sep: 9, sept: 9, september: 9, सितंबर: 9, सितम्बर: 9,
  oct: 10, october: 10, अक्टूबर: 10,
  nov: 11, november: 11, नवंबर: 11, नवम्बर: 11,
  dec: 12, december: 12, दिसंबर: 12, दिसम्बर: 12,
};

/** Parses YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, or "20 December 2027" / "20 Dec 2027" into YYYY-MM-DD. */
export function parseNaturalDate(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/(\d+)(st|nd|rd|th)\b/g, '$1').replace(/[,]+/g, ' ').replace(/\s+/g, ' ');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidIsoDate(s) ? s : null;
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(s);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  const named = /^(\d{1,2})\s+([\p{L}]+)\s+(\d{4})$/u.exec(s);
  if (named && MONTHS[named[2]!]) {
    const m = String(MONTHS[named[2]!]).padStart(2, '0');
    const d = named[1]!.padStart(2, '0');
    const iso = `${named[3]}-${m}-${d}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  const namedUs = /^([\p{L}]+)\s+(\d{1,2})\s+(\d{4})$/u.exec(s);
  if (namedUs && MONTHS[namedUs[1]!]) {
    const m = String(MONTHS[namedUs[1]!]).padStart(2, '0');
    const d = namedUs[2]!.padStart(2, '0');
    const iso = `${namedUs[3]}-${m}-${d}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

const f = (
  key: string,
  scope: VehicleFieldScope,
  column: string,
  group: VehicleFieldGroup,
  label: string,
  type: VehicleFieldType,
  opts: Partial<Omit<FieldSpec, 'key' | 'scope' | 'column' | 'group' | 'label' | 'type'>> & { aliases: string[] },
): FieldSpec => ({
  key,
  scope,
  column,
  group,
  label,
  type,
  unit: opts.unit ?? null,
  editable: opts.editable ?? true,
  sensitive: opts.sensitive ?? false,
  adminOnly: opts.adminOnly ?? false,
  requiresMoneyPermission: opts.requiresMoneyPermission ?? false,
  risk: opts.risk ?? 'low',
  nullable: opts.nullable ?? true,
  min: opts.min,
  max: opts.max,
  minLength: opts.minLength,
  maxLength: opts.maxLength,
  enumValues: opts.enumValues,
  aliases: opts.aliases,
  hint: opts.hint,
  normalize: opts.normalize,
  validate: opts.validate,
});

export const VEHICLE_FIELD_REGISTRY: FieldSpec[] = [
  // ---- Basic vehicle information (model level)
  f('name', 'vehicle', 'name', 'basic', 'Model name', 'text', {
    nullable: false, minLength: 2, maxLength: 80, risk: 'medium',
    aliases: ['name', 'model', 'model name', 'car name', 'naam', 'gaadi ka naam', 'नाम', 'मॉडल'],
  }),
  f('brand', 'vehicle', 'brand', 'basic', 'Brand', 'text', {
    nullable: false, minLength: 2, maxLength: 40, risk: 'medium',
    aliases: ['brand', 'make', 'company', 'manufacturer', 'ब्रांड', 'कंपनी'],
  }),
  f('variant', 'vehicle', 'variant', 'basic', 'Variant', 'text', {
    maxLength: 60,
    aliases: ['variant', 'trim', 'edition', 'model variant', 'वेरिएंट'],
  }),
  f('modelYear', 'vehicle', 'model_year', 'basic', 'Model year', 'int', {
    min: 1990, max: 2100,
    aliases: ['model year', 'year', 'saal', 'मॉडल ईयर'],
  }),
  f('category', 'vehicle', 'category', 'basic', 'Vehicle category', 'enum', {
    nullable: false, enumValues: [...VEHICLE_CATEGORIES],
    aliases: ['category', 'type', 'body type', 'segment', 'class', 'कैटेगरी', 'प्रकार'],
  }),
  f('fuel', 'vehicle', 'fuel', 'basic', 'Fuel type', 'enum', {
    nullable: false, enumValues: [...FUEL_TYPES],
    aliases: ['fuel', 'fuel type', 'petrol', 'diesel', 'cng', 'ev', 'electric', 'ईंधन', 'फ्यूल'],
  }),
  f('transmission', 'vehicle', 'transmission', 'basic', 'Transmission', 'enum', {
    nullable: false, enumValues: [...TRANSMISSIONS],
    aliases: ['transmission', 'gearbox', 'gear', 'auto', 'manual', 'ट्रांसमिशन', 'गियर'],
  }),
  f('seats', 'vehicle', 'seats', 'basic', 'Seating capacity', 'int', {
    nullable: false, min: 2, max: 12,
    aliases: ['seats', 'seating', 'seating capacity', 'seat', 'seater', 'सीट', 'सीटिंग'],
  }),
  f('features', 'vehicle', 'features', 'basic', 'Features', 'list', {
    nullable: false,
    aliases: ['features', 'feature', 'specs', 'amenities', 'फीचर्स'],
  }),
  f('description', 'vehicle', 'description', 'basic', 'Description', 'text', {
    maxLength: 1000,
    aliases: ['description', 'desc', 'summary', 'about', 'विवरण'],
  }),

  // ---- Basic vehicle information (physical unit level)
  f('registrationNumber', 'unit', 'registration_number', 'basic', 'Registration number', 'text', {
    risk: 'high', sensitive: true, maxLength: 20,
    normalize: (v) => (typeof v === 'string' && v.trim() ? normalizeRegistration(v) : null),
    validate: (v) => (v === null || (typeof v === 'string' && INDIAN_REG_PATTERN.test(v)) ? null : 'Enter a valid Indian registration number like CG 08 AB 1234 or 22 BH 1234 AA.'),
    aliases: ['registration', 'registration number', 'reg', 'reg no', 'reg number', 'number plate', 'plate', 'gadi number', 'gaadi number', 'gadi no', 'car number', 'rc number', 'no plate', 'नंबर प्लेट', 'नंबर', 'गाड़ी नंबर', 'रजिस्ट्रेशन'],
    hint: 'Example: CG 08 AB 1234 or 22 BH 1234 AA',
  }),
  f('fleetCode', 'unit', 'fleet_code', 'operations', 'Fleet ID', 'text', {
    maxLength: 32,
    normalize: (v) => (typeof v === 'string' && v.trim() ? normalizeCode(v) : null),
    aliases: ['fleet id', 'fleet code', 'car code', 'unit code', 'asset id', 'फ्लीट आईडी'],
  }),
  f('nickname', 'unit', 'nickname', 'basic', 'Vehicle nickname', 'text', {
    maxLength: 40,
    aliases: ['nickname', 'nick name', 'alias', 'pet name', 'call name', 'निकनेम', 'उपनाम'],
  }),
  f('manufacturingYear', 'unit', 'manufacturing_year', 'basic', 'Manufacturing year', 'int', {
    min: 1990, max: 2100,
    aliases: ['manufacturing year', 'mfg year', 'make year', 'built year', 'मैन्युफैक्चरिंग ईयर'],
  }),
  f('registrationDate', 'unit', 'registration_date', 'basic', 'Registration date', 'date', {
    aliases: ['registration date', 'reg date', 'rc date', 'purchase date', 'रजिस्ट्रेशन डेट'],
  }),
  f('color', 'unit', 'color', 'basic', 'Colour', 'text', {
    maxLength: 30,
    aliases: ['color', 'colour', 'rang', 'paint', 'gaadi ka colour', 'gaadi ka color', 'gadi ka colour', 'car colour', 'car color', 'रंग', 'कलर'],
  }),
  f('chassisNumber', 'unit', 'chassis_number', 'basic', 'Chassis number', 'text', {
    risk: 'high', sensitive: true, minLength: 5, maxLength: 30,
    normalize: (v) => (typeof v === 'string' && v.trim() ? normalizeCode(v) : null),
    validate: (v) => (v === null || (typeof v === 'string' && CHASSIS_ENGINE_PATTERN.test(v)) ? null : 'Chassis number must be 5–30 alphanumeric characters.'),
    aliases: ['chassis', 'chassis number', 'chassis no', 'chasis', 'chasis no', 'चेसिस', 'चेसिस नंबर'],
  }),
  f('engineNumber', 'unit', 'engine_number', 'basic', 'Engine number', 'text', {
    risk: 'high', sensitive: true, minLength: 5, maxLength: 30,
    normalize: (v) => (typeof v === 'string' && v.trim() ? normalizeCode(v) : null),
    validate: (v) => (v === null || (typeof v === 'string' && CHASSIS_ENGINE_PATTERN.test(v)) ? null : 'Engine number must be 5–30 alphanumeric characters.'),
    aliases: ['engine', 'engine number', 'engine no', 'motor number', 'इंजन', 'इंजन नंबर'],
  }),
  f('vin', 'unit', 'vin', 'basic', 'VIN', 'text', {
    risk: 'high', sensitive: true, minLength: 17, maxLength: 17,
    normalize: (v) => (typeof v === 'string' && v.trim() ? normalizeCode(v) : null),
    validate: (v) => (v === null || (typeof v === 'string' && VIN_PATTERN.test(v)) ? null : 'VIN must be 17 alphanumeric characters (excluding I, O and Q).'),
    aliases: ['vin', 'vin number', 'vin no', 'vehicle identification number', 'वीआईएन'],
    hint: '17-character ISO 3779 VIN (no I, O, Q)',
  }),

  // ---- Odometer and usage
  f('odometerKm', 'unit', 'odometer_km', 'odometer', 'Current odometer', 'int', {
    nullable: false, unit: 'km', min: 0, max: 2_000_000, risk: 'high', sensitive: true,
    aliases: ['odometer', 'odometer reading', 'meter', 'meter reading', 'metre', 'kilometre', 'kilometres', 'kilometer', 'kilometers', 'km', 'km reading', 'mileage reading', 'reading', 'odo', 'मीटर', 'ओडोमीटर', 'किलोमीटर', 'रीडिंग'],
  }),
  f('previousOdometerKm', 'unit', 'previous_odometer_km', 'odometer', 'Previous odometer', 'int', {
    editable: false, unit: 'km',
    aliases: ['previous odometer', 'old odometer', 'last odometer', 'pichli reading', 'पिछली रीडिंग'],
  }),

  // ---- Legal and insurance
  f('insuranceProvider', 'unit', 'insurance_provider', 'legal', 'Insurance provider', 'text', {
    maxLength: 80,
    aliases: ['insurance provider', 'insurance company', 'insurer', 'bima company', 'इंश्योरेंस कंपनी'],
  }),
  f('insurancePolicyNumber', 'unit', 'insurance_policy_number', 'legal', 'Policy number', 'text', {
    maxLength: 60,
    normalize: (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null),
    aliases: ['policy number', 'policy no', 'insurance policy', 'insurance number', 'policy', 'पॉलिसी नंबर'],
  }),
  f('insuranceStartDate', 'unit', 'insurance_start_date', 'legal', 'Insurance start date', 'date', {
    aliases: ['insurance start', 'insurance start date', 'policy start', 'policy start date'],
  }),
  f('insuranceExpiryDate', 'unit', 'insurance_expiry_date', 'legal', 'Insurance expiry date', 'date', {
    risk: 'medium',
    aliases: ['insurance', 'insurance expiry', 'insurance expiry date', 'insurance valid', 'insurance validity', 'policy expiry', 'insurance khatam', 'bima expiry', 'beema expiry', 'bima', 'beema', 'इंश्योरेंस', 'बीमा', 'बीमा खत्म'],
  }),
  f('pucNumber', 'unit', 'puc_number', 'legal', 'PUC certificate number', 'text', {
    maxLength: 60,
    normalize: (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : null),
    aliases: ['puc number', 'puc no', 'pollution number', 'puc certificate', 'पीयूसी नंबर'],
  }),
  f('pucExpiryDate', 'unit', 'puc_expiry_date', 'legal', 'PUC expiry date', 'date', {
    risk: 'medium',
    aliases: ['puc', 'puc expiry', 'puc expiry date', 'puc valid', 'puc validity', 'pollution', 'pollution expiry', 'puc khatam', 'प्रदूषण', 'पीयूसी'],
  }),
  f('fitnessExpiryDate', 'unit', 'fitness_expiry_date', 'legal', 'Fitness certificate expiry', 'date', {
    risk: 'medium',
    aliases: ['fitness', 'fitness expiry', 'fitness certificate', 'fitness certificate expiry', 'fitness valid', 'fc expiry', 'फिटनेस'],
  }),
  f('roadTaxValidUntil', 'unit', 'road_tax_valid_until', 'legal', 'Road tax validity', 'date', {
    risk: 'medium',
    aliases: ['road tax', 'road tax validity', 'road tax expiry', 'tax validity', 'tax expiry', 'रोड टैक्स'],
  }),
  f('permitValidUntil', 'unit', 'permit_valid_until', 'legal', 'Permit validity', 'date', {
    risk: 'medium',
    aliases: ['permit', 'permit validity', 'permit expiry', 'permit valid', 'परमिट'],
  }),
  f('rcStatus', 'unit', 'rc_status', 'legal', 'RC status', 'enum', {
    enumValues: [...RC_STATUSES], risk: 'high', sensitive: true,
    aliases: ['rc status', 'registration status', 'rc', 'आरसी स्टेटस'],
  }),

  // ---- Commercial information
  f('basePricePaise', 'vehicle', 'base_price_paise', 'commercial', 'Daily rental price', 'money_paise', {
    nullable: false, unit: '₹', min: 10_000, max: 10_000_000, risk: 'medium',
    aliases: ['price', 'daily price', 'daily rent', 'rent', 'rate', 'tariff', 'kiraya', 'kiraaya', 'daam', 'dam', 'base price', 'per day price', 'किराया', 'दाम', 'कीमत', 'रेट'],
  }),
  f('weekendPricePaise', 'vehicle', 'weekend_price_paise', 'commercial', 'Weekend rental price', 'money_paise', {
    unit: '₹', min: 10_000, max: 10_000_000, risk: 'medium',
    aliases: ['weekend price', 'weekend rent', 'weekend rate', 'वीकेंड किराया', 'वीकेंड प्राइस'],
  }),
  f('seasonalPricePaise', 'vehicle', 'seasonal_price_paise', 'commercial', 'Seasonal price', 'money_paise', {
    unit: '₹', min: 10_000, max: 10_000_000, risk: 'medium',
    aliases: ['seasonal price', 'season price', 'peak price', 'festival price', 'सीजनल प्राइस'],
  }),
  f('minPricePaise', 'vehicle', 'min_price_paise', 'commercial', 'Lowest allowed price', 'money_paise', {
    unit: '₹', min: 10_000, max: 10_000_000, risk: 'medium',
    aliases: ['min price', 'minimum price', 'floor price', 'lowest price'],
  }),
  f('maxPricePaise', 'vehicle', 'max_price_paise', 'commercial', 'Highest allowed price', 'money_paise', {
    unit: '₹', min: 10_000, max: 10_000_000, risk: 'medium',
    aliases: ['max price', 'maximum price', 'ceiling price', 'highest price'],
  }),
  f('securityDepositPaise', 'vehicle', 'security_deposit_paise', 'commercial', 'Security deposit', 'money_paise', {
    nullable: false, unit: '₹', min: 0, max: 10_000_000, risk: 'medium',
    aliases: ['deposit', 'security deposit', 'security', 'jama', 'डिपॉज़िट', 'डिपॉजिट', 'जमा'],
  }),
  f('minRentalDays', 'vehicle', 'min_rental_days', 'commercial', 'Minimum rental duration', 'int', {
    unit: 'days', min: 1, max: 365,
    aliases: ['min rental days', 'minimum rental duration', 'min days', 'minimum days', 'min duration'],
  }),
  f('maxRentalDays', 'vehicle', 'max_rental_days', 'commercial', 'Maximum rental duration', 'int', {
    unit: 'days', min: 1, max: 365,
    aliases: ['max rental days', 'maximum rental duration', 'max days', 'maximum days', 'max duration'],
  }),
  f('acquisitionCostPaise', 'unit', 'acquisition_cost_paise', 'commercial', 'Acquisition cost', 'money_paise', {
    unit: '₹', min: 0, max: 10_000_000_000, risk: 'high', sensitive: true, requiresMoneyPermission: true, adminOnly: true,
    aliases: ['acquisition cost', 'purchase price', 'buy price', 'cost price', 'khareed price', 'खरीद मूल्य'],
  }),
  f('estimatedValuePaise', 'unit', 'estimated_value_paise', 'commercial', 'Estimated vehicle value', 'money_paise', {
    unit: '₹', min: 0, max: 10_000_000_000, risk: 'medium', sensitive: true, requiresMoneyPermission: true,
    aliases: ['estimated value', 'current value', 'resale value', 'market value', 'valuation', 'gaadi ki value'],
  }),

  // ---- Maintenance and service
  f('serviceIntervalKm', 'unit', 'service_interval_km', 'maintenance', 'Service interval', 'int', {
    nullable: false, unit: 'km', min: 500, max: 100_000,
    aliases: ['service interval', 'service every', 'servicing interval', 'har service'],
  }),
  f('lastServiceKm', 'unit', 'last_service_km', 'maintenance', 'Last service odometer', 'int', {
    unit: 'km', min: 0, max: 2_000_000,
    aliases: ['last service km', 'last service odometer', 'pichli service km'],
  }),
  f('lastServiceOn', 'unit', 'last_service_on', 'maintenance', 'Last service date', 'date', {
    aliases: ['last service date', 'last serviced', 'pichli service date'],
  }),
  f('nextServiceDueKm', 'unit', 'next_service_due_km', 'maintenance', 'Next service due (km)', 'int', {
    unit: 'km', min: 0, max: 2_000_000,
    aliases: ['next service', 'next service km', 'next service due', 'next service due km', 'service due', 'next servicing', 'agli service', 'अगली सर्विस'],
  }),
  f('nextServiceDueOn', 'unit', 'next_service_due_on', 'maintenance', 'Next service due (date)', 'date', {
    aliases: ['next service date', 'next service due date', 'service due date', 'agli service date'],
  }),
  f('tyreCondition', 'unit', 'tyre_condition', 'maintenance', 'Tyre condition', 'text', {
    maxLength: 60,
    aliases: ['tyre condition', 'tire condition', 'tyres', 'tires', 'tyre', 'tire', 'टायर कंडीशन', 'टायर'],
  }),
  f('batteryCondition', 'unit', 'battery_condition', 'maintenance', 'Battery condition', 'text', {
    maxLength: 60,
    aliases: ['battery condition', 'battery', 'battery health', 'बैटरी कंडीशन', 'बैटरी'],
  }),

  // ---- Fleet operations
  f('homeCity', 'unit', 'home_city', 'operations', 'Current branch', 'text', {
    maxLength: 32,
    normalize: (v) => (typeof v === 'string' && v.trim() ? v.trim().toUpperCase().replace(/\s+/g, '_') : null),
    aliases: ['branch', 'city', 'home branch', 'home city', 'location', 'current branch', 'शाखा', 'शहर', 'ब्रांच'],
  }),
  f('parkingLocation', 'unit', 'parking_location', 'operations', 'Assigned parking location', 'text', {
    maxLength: 120,
    aliases: ['parking', 'parking location', 'slot', 'parking slot', 'bay', 'stand', 'पार्किंग'],
  }),
  f('status', 'unit', 'status', 'operations', 'Vehicle activation status', 'enum', {
    nullable: false, enumValues: [...UNIT_STATUSES], risk: 'high', sensitive: true,
    aliases: ['status', 'activation status', 'active', 'inactive', 'retired', 'retire', 'स्टेटस'],
  }),
  f('isActive', 'vehicle', 'is_active', 'operations', 'Shown on website', 'bool', {
    nullable: false, risk: 'medium',
    aliases: ['listed', 'shown on website', 'visible', 'catalog active', 'website active'],
  }),
  f('isFeatured', 'vehicle', 'is_featured', 'operations', 'Featured on Home', 'bool', {
    nullable: false,
    aliases: ['featured', 'home featured', 'highlight'],
  }),
  f('notes', 'unit', 'notes', 'operations', 'Admin notes', 'text', {
    maxLength: 1000,
    aliases: ['notes', 'note', 'admin notes', 'remark', 'remarks', 'comment', 'नोट', 'नोट्स'],
  }),
];

export const FIELD_BY_KEY = new Map<string, FieldSpec>(VEHICLE_FIELD_REGISTRY.map((spec) => [spec.key, spec]));

/** Public metadata returned by GET /v1/staff/vehicle-fields (no SQL column names). */
export function getPublicFieldRegistry(): VehicleFieldDefinition[] {
  return VEHICLE_FIELD_REGISTRY.map(({ column: _c, min: _min, max: _max, minLength: _ml, maxLength: _xl, nullable: _n, normalize: _norm, validate: _val, ...pub }) => pub);
}

/** Matches a natural-language word or phrase against the field registry's aliases. */
export function matchFieldByAlias(text: string): FieldSpec | null {
  const norm = text.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!norm) return null;
  let best: { spec: FieldSpec; len: number } | null = null;
  for (const spec of VEHICLE_FIELD_REGISTRY) {
    if (!spec.editable) continue;
    const candidates = [spec.key.toLowerCase(), spec.label.toLowerCase(), ...spec.aliases.map((a) => a.toLowerCase())];
    for (const alias of candidates) {
      if (norm === alias) return spec;
      const re = new RegExp(`(^|\\s)${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'u');
      if (re.test(norm) && (!best || alias.length > best.len)) {
        best = { spec, len: alias.length };
      }
    }
  }
  return best?.spec ?? null;
}

export function formatFieldValue(spec: Pick<FieldSpec, 'type' | 'unit'>, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not set';
  if (spec.type === 'money_paise') return formatRupees(Number(value));
  if (spec.type === 'bool') return value ? 'Yes' : 'No';
  if (spec.type === 'list') return Array.isArray(value) && value.length ? value.join(', ') : 'None';
  if (spec.type === 'date' && typeof value === 'string') {
    if (!isValidIsoDate(value)) return value;
    return new Date(`${value}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  if (spec.type === 'int') {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value);
    const formatted = n.toLocaleString('en-IN');
    return spec.unit ? `${formatted} ${spec.unit}` : formatted;
  }
  return String(value);
}

/** Validates and normalizes one field value. Expects money values already in paise! */
export function validateFieldValue(spec: FieldSpec, raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (!spec.editable) return { ok: false, error: `${spec.label} is read-only and computed automatically.` };
  const normalized = spec.normalize ? spec.normalize(raw) : raw;
  if (normalized === null || normalized === undefined || (typeof normalized === 'string' && normalized.trim() === '')) {
    if (!spec.nullable) return { ok: false, error: `${spec.label} cannot be empty.` };
    return { ok: true, value: null };
  }

  switch (spec.type) {
    case 'text': {
      if (typeof normalized !== 'string') return { ok: false, error: `${spec.label} must be text.` };
      const v = normalized.trim();
      if (spec.minLength !== undefined && v.length < spec.minLength) return { ok: false, error: `${spec.label} must be at least ${spec.minLength} characters.` };
      if (spec.maxLength !== undefined && v.length > spec.maxLength) return { ok: false, error: `${spec.label} must be at most ${spec.maxLength} characters.` };
      const customErr = spec.validate?.(v);
      if (customErr) return { ok: false, error: customErr };
      return { ok: true, value: v };
    }
    case 'int': {
      const n = typeof normalized === 'number' ? normalized : Number(String(normalized).replace(/[,\s]/g, ''));
      if (!Number.isInteger(n)) return { ok: false, error: `${spec.label} must be a whole number.` };
      if (spec.min !== undefined && n < spec.min) return { ok: false, error: `${spec.label} cannot be below ${spec.min.toLocaleString('en-IN')}.` };
      if (spec.max !== undefined && n > spec.max) return { ok: false, error: `${spec.label} cannot exceed ${spec.max.toLocaleString('en-IN')}.` };
      return { ok: true, value: n };
    }
    case 'money_paise': {
      const n = typeof normalized === 'number' ? Math.round(normalized) : Math.round(Number(String(normalized).replace(/[₹,\s]/g, '')));
      if (!Number.isFinite(n) || !Number.isInteger(n)) return { ok: false, error: `${spec.label} must be a valid amount.` };
      if (n < 0) return { ok: false, error: `${spec.label} cannot be negative.` };
      if (spec.min !== undefined && n < spec.min) return { ok: false, error: `${spec.label} must be at least ${formatRupees(spec.min)}.` };
      if (spec.max !== undefined && n > spec.max) return { ok: false, error: `${spec.label} cannot exceed ${formatRupees(spec.max)}.` };
      return { ok: true, value: n };
    }
    case 'date': {
      if (typeof normalized !== 'string') return { ok: false, error: `${spec.label} must be a valid date (YYYY-MM-DD).` };
      const iso = parseNaturalDate(normalized);
      if (!iso) return { ok: false, error: `${spec.label} must be a valid calendar date (e.g. 2027-12-20).` };
      return { ok: true, value: iso };
    }
    case 'bool': {
      if (typeof normalized === 'boolean') return { ok: true, value: normalized };
      if (typeof normalized === 'string') {
        const s = normalized.trim().toLowerCase();
        if (['true', 'yes', '1', 'haan', 'on'].includes(s)) return { ok: true, value: true };
        if (['false', 'no', '0', 'nahi', 'off'].includes(s)) return { ok: true, value: false };
      }
      return { ok: false, error: `${spec.label} must be true or false.` };
    }
    case 'enum': {
      if (typeof normalized !== 'string') return { ok: false, error: `${spec.label} must be one of ${(spec.enumValues ?? []).join(', ')}.` };
      const match = (spec.enumValues ?? []).find((ev) => ev.toLowerCase() === normalized.trim().toLowerCase());
      if (!match) return { ok: false, error: `${spec.label} must be one of ${(spec.enumValues ?? []).join(', ')}.` };
      return { ok: true, value: match };
    }
    case 'list': {
      if (!Array.isArray(normalized)) return { ok: false, error: `${spec.label} must be a list of items.` };
      const cleaned = normalized
        .map((x) => String(x).trim())
        .filter((x) => x.length >= 2 && x.length <= 40)
        .slice(0, 12);
      return { ok: true, value: cleaned };
    }
  }
}

export interface ExpiryInput {
  status: 'ACTIVE' | 'RETIRED';
  registrationNumber: string | null;
  insuranceExpiryDate: string | null;
  pucExpiryDate: string | null;
  fitnessExpiryDate: string | null;
  roadTaxValidUntil: string | null;
  permitValidUntil: string | null;
  nextServiceDueKm: number;
  nextServiceDueOn: string | null;
  odometerKm: number;
  kmToService: number;
}

const daysBetween = (fromYmd: string, toYmd: string) =>
  Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86_400_000);

export interface AlertThresholds {
  insuranceAlertDays?: number;
  pucAlertDays?: number;
  fitnessAlertDays?: number;
  roadTaxAlertDays?: number;
  permitAlertDays?: number;
  serviceAlertDays?: number;
  serviceAlertKm?: number;
}

/** Computes compliance/expiry alerts for one vehicle using configured thresholds. Retired vehicles emit no operational alerts. */
export function computeExpiryAlerts(u: ExpiryInput, today = istDate(new Date()), thresholds: AlertThresholds = {}): VehicleExpiryAlert[] {
  if (u.status === 'RETIRED') return [];
  const alerts: VehicleExpiryAlert[] = [];

  if (!u.registrationNumber) {
    alerts.push({ kind: 'REGISTRATION', label: 'Registration number', status: 'MISSING', dueDate: null, daysLeft: null, detail: 'Registration number is missing.' });
  }

  const docs: { kind: VehicleExpiryAlert['kind']; label: string; date: string | null; warnDays: number }[] = [
    { kind: 'INSURANCE', label: 'Insurance', date: u.insuranceExpiryDate, warnDays: thresholds.insuranceAlertDays ?? 30 },
    { kind: 'PUC', label: 'PUC certificate', date: u.pucExpiryDate, warnDays: thresholds.pucAlertDays ?? 30 },
    { kind: 'FITNESS', label: 'Fitness certificate', date: u.fitnessExpiryDate, warnDays: thresholds.fitnessAlertDays ?? 30 },
    { kind: 'ROAD_TAX', label: 'Road tax', date: u.roadTaxValidUntil, warnDays: thresholds.roadTaxAlertDays ?? 30 },
    { kind: 'PERMIT', label: 'Permit', date: u.permitValidUntil, warnDays: thresholds.permitAlertDays ?? 30 },
  ];

  for (const d of docs) {
    if (!d.date) continue; // Do not fabricate missing dates; only flag when recorded OR use fleet query for missing
    const left = daysBetween(today, d.date);
    if (left < 0) {
      alerts.push({ kind: d.kind, label: d.label, status: 'EXPIRED', dueDate: d.date, daysLeft: left, detail: `${d.label} expired ${-left} ${-left === 1 ? 'day' : 'days'} ago (${formatFieldValue({ type: 'date', unit: null }, d.date)}).` });
    } else if (left <= d.warnDays) {
      alerts.push({ kind: d.kind, label: d.label, status: 'DUE_SOON', dueDate: d.date, daysLeft: left, detail: `${d.label} expires in ${left} ${left === 1 ? 'day' : 'days'} (${formatFieldValue({ type: 'date', unit: null }, d.date)}).` });
    }
  }

  const serviceWarnKm = thresholds.serviceAlertKm ?? 1000;
  const serviceWarnDays = thresholds.serviceAlertDays ?? 14;
  const serviceDaysLeft = u.nextServiceDueOn ? daysBetween(today, u.nextServiceDueOn) : null;
  if (u.kmToService < 0 || (serviceDaysLeft !== null && serviceDaysLeft < 0)) {
    const why = u.kmToService < 0 ? `${(-u.kmToService).toLocaleString('en-IN')} km overdue` : `${-serviceDaysLeft!} days overdue`;
    alerts.push({ kind: 'SERVICE', label: 'Service', status: 'EXPIRED', dueDate: u.nextServiceDueOn, daysLeft: serviceDaysLeft, detail: `Service overdue (${why}).` });
  } else if (u.kmToService <= serviceWarnKm || (serviceDaysLeft !== null && serviceDaysLeft <= serviceWarnDays)) {
    const why = u.kmToService <= serviceWarnKm ? `due in ${u.kmToService.toLocaleString('en-IN')} km` : `due in ${serviceDaysLeft} days`;
    alerts.push({ kind: 'SERVICE', label: 'Service', status: 'DUE_SOON', dueDate: u.nextServiceDueOn, daysLeft: serviceDaysLeft, detail: `Service due soon (${why}).` });
  }

  return alerts;
}
