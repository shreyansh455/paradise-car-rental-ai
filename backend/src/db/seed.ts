import { pool, tx } from './pool.ts';
import { migrate } from './migrate.ts';
import { hashPassword } from '../lib/security.ts';
import { normalizeEmail, normalizePhone } from '../lib/format.ts';
import { ALL_PERMISSIONS } from '../modules/users/repo.ts';
import { DEV_TEST_ACCOUNTS } from '../lib/dev-accounts.ts';

/**
 * Seeds reference data. Idempotent: existing rows are left alone, so admins' later edits survive re-runs.
 *
 * The fleet below is the website's current catalogue (src/constants.tsx), so the website, the app and the
 * admin all start from the same cars and prices. Image URLs are the website's; replace them with photos you
 * own before launch. Each catalogue entry gets one physical unit; add more units per model from the admin API.
 *
 * No default passwords exist. An admin is created only if BOOTSTRAP_ADMIN_* variables are set.
 */

const CITIES = [
  { code: 'BHILAI', name: 'Bhilai', sort: 1 },
  { code: 'DURG', name: 'Durg', sort: 2 },
  { code: 'RAJNANDGAON', name: 'Rajnandgaon', sort: 3 },
];

type Seed = [id: string, name: string, brand: string, category: string, fuel: string, seats: number, priceRupees: number, depositRupees: number, image: string, features: string[]];

const FLEET: Seed[] = [
  ['swift-01', 'Swift VXI (Manual)', 'Maruti Suzuki', 'Hatchback', 'Petrol', 5, 2200, 2000, 'https://blogger.googleusercontent.com/img/b/R29vZ2xl/AVvXsEhSfWJ-21aVfjIBi6JdkDALKmnxEjx9IM2IFxRSz1RzLKsRlJJfZ4ZCIfElKq3cVzxJkM53rdnvUyk3gNzaV8s_GWBN1uxY5Fv5i6iG9EF5Y1r6swXFdGseuX8iJctoiPWYk7ZXdzqoI6yActGjwnCZEHCb0rROw7WPWIUsyGQHR67ceXFzEYS609QL07ql/s600/suzuki-swift-super-black-pearl-noir.jpg', ['Sporty Looks', 'High Mileage', 'Clean Interior']],
  ['baleno-01', 'Baleno Alpha (Manual)', 'Maruti Suzuki', 'Hatchback', 'Petrol', 5, 2500, 2000, 'https://tse2.mm.bing.net/th/id/OIP.ti8TwSx10P1bwiGlNvNaKAHaD7?cb=defcachec2&rs=1&pid=ImgDetMain&o=7&rm=3', ['Premium Hatch', 'Touchscreen', 'Spacious']],
  ['dzire-01', 'Dzire VXI (Manual)', 'Maruti Suzuki', 'Sedan', 'Petrol', 5, 2700, 2000, 'https://imgd-ct.aeplcdn.com/664x415/n/p7uvk9b_1794597.jpg?q=80', ['Classic Sedan', 'Best Comfort', 'Large Boot']],
  ['i20-01', 'i20 Asta (Manual)', 'Hyundai', 'Hatchback', 'Petrol', 5, 3200, 2000, 'https://images.91wheels.com/assets/uploads/swatchs/i20_AtlasWhitewithAbyssBlack1694159581.jpg?w=900&q=60', ['Electric Sunroof', 'Smart Connectivity', 'Wireless Charging']],
  ['brezza-01', 'Brezza ZXI (Manual)', 'Maruti Suzuki', 'SUV', 'Petrol', 5, 3000, 3000, 'https://tse1.mm.bing.net/th/id/OIP.6A7OqYkrzKNsRlDlSu-SjQHaFN?cb=defcachec2&rs=1&pid=ImgDetMain&o=7&rm=3', ['Compact SUV', 'Solid Build', 'Smart Hybrid']],
  ['ertiga-01', 'Ertiga (White) Manual', 'Maruti Suzuki', 'SUV', 'Petrol', 7, 3500, 3000, 'https://www.arubatopdrive.com/files/SUZUKI-ERTIGA-2019_white_.png', ['7-Seater', 'Family Favorite', 'Dual AC']],
  ['hyryder-01', 'Hyryder (Manual)', 'Toyota', 'SUV', 'Petrol', 5, 3500, 3000, 'https://tse2.mm.bing.net/th/id/OIP.TJu60olFYi1QFOga1buB9gHaE6?cb=defcachec2&rs=1&pid=ImgDetMain&o=7&rm=3', ['Hybrid Tech', 'Toyota Reliability', 'Premium Interior']],
  ['creta-01', 'Creta (Manual) Diesel', 'Hyundai', 'SUV', 'Diesel', 5, 4500, 5000, 'https://imgd.aeplcdn.com/642x336/n/cw/ec/106815/creta-exterior-right-front-three-quarter-3.jpeg?isig=0&q=80', ['Panoramic Sunroof', 'Ventilated Seats', 'Premium Audio']],
  ['scorpio-s11-01', 'Scorpio S11 (Manual) Diesel', 'Mahindra', 'SUV', 'Diesel', 7, 4500, 5000, 'https://tse4.mm.bing.net/th/id/OIP.gyNEj69jU99Nz6tbgsL_CQHaEc?cb=defcachec2&rs=1&pid=ImgDetMain&o=7&rm=3', ['Captain Seats', 'Classic Scorpio Power', 'Rugged Build']],
  ['innova-01', 'Innova Crysta (White) Manual', 'Toyota', 'Luxury', 'Diesel', 7, 4500, 5000, 'https://tse2.mm.bing.net/th/id/OIP.FsMv2YuCNv1NrT0gBBPqSgHaEo?cb=defcachec2&w=1200&h=750&rs=1&pid=ImgDetMain&o=7&rm=3', ['Utmost Comfort', 'Highway King', 'Large Luggage Space']],
  ['alcazar-01', 'Alcazar (Manual) Diesel', 'Hyundai', 'SUV', 'Diesel', 6, 5000, 5000, 'https://stimg.cardekho.com/images/car-images/930x620/Hyundai/Alcazar/11021/Hyundai-Alcazar-Platinum-AE-7Str-Diesel/1721043439524/227_Polar-White_b2b5b9.jpg?tr=w-898', ['6-Seater Luxury', 'Table Trays', '360 Camera']],
  ['thar-roxx-01', 'Thar Roxx (Manual) 4x2', 'Mahindra', 'SUV', 'Diesel', 5, 6000, 5000, 'https://tse2.mm.bing.net/th/id/OIP._0pWzsVm-XIlLEd8LQpquAHaE0?cb=defcachec2&rs=1&pid=ImgDetMain&o=7&rm=3', ['5-Door Thar', 'Premium AT Box', 'Road Presence', 'Skyroof']],
  ['scorpio-n-01', 'Scorpio N (Manual) Diesel', 'Mahindra', 'SUV', 'Diesel', 7, 5500, 5000, 'https://imgd.aeplcdn.com/1056x594/n/sqncbeb_1756907.jpg?q=80&wm=1', ['The Big Daddy', 'Commanding View', 'Adrenox Tech']],
  ['xuv700-01', 'XUV 700 AX7 (Manual) Diesel', 'Mahindra', 'SUV', 'Diesel', 7, 7000, 5000, 'https://tse3.mm.bing.net/th/id/OIP.hiDUvvX7a6KLT7o1drcFPgHaD5?cb=defcachec2&rs=1&pid=ImgDetMain&o=7&rm=3', ['Smart ADAS', 'Memory Seats', 'Skyroof']],
];

// The website's home page features the last two cars in its catalogue.
const FEATURED = new Set(['scorpio-n-01', 'xuv700-01']);

export async function seed(): Promise<void> {
  await migrate();
  await tx(async (db) => {
    for (const c of CITIES) {
      await db.query(`INSERT INTO cities (code, name, sort_order) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING`, [c.code, c.name, c.sort]);
    }
    for (const [i, [id, name, brand, category, fuel, seats, price, deposit, image, features]] of FLEET.entries()) {
      const inserted = await db.query(
        `INSERT INTO vehicles (id, name, brand, category, fuel, transmission, seats, base_price_paise, security_deposit_paise, features, is_featured, sort_order)
         VALUES ($1, $2, $3, $4, $5, 'Manual', $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING RETURNING id`,
        [id, name, brand, category, fuel, seats, price * 100, deposit * 100, features, FEATURED.has(id), i],
      );
      if (inserted.rowCount) {
        await db.query(`INSERT INTO vehicle_images (vehicle_id, url, alt, sort_order) VALUES ($1, $2, $3, 0)`, [id, image, `${brand} ${name}`]);
        await db.query(`INSERT INTO vehicle_units (vehicle_id) VALUES ($1)`, [id]);
      }
    }

    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
    const phone = process.env.BOOTSTRAP_ADMIN_PHONE?.trim();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    if (email || phone) {
      const normEmail = email ? normalizeEmail(email) : null;
      const normPhone = phone ? normalizePhone(phone) : null;
      const exists = await db.query('SELECT id FROM users WHERE email = $1 OR phone = $2', [normEmail, normPhone]);
      if (!exists.rowCount) {
        if (password && password.length < 12) throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters.');
        await db.query(
          `INSERT INTO users (name, email, phone, password_hash, role, permissions, phone_verified_at, must_change_password) VALUES ($1, $2, $3, $4, 'ADMIN', $5, $6, $7)`,
          [process.env.BOOTSTRAP_ADMIN_NAME ?? 'Paradise Admin', normEmail, normPhone, password ? await hashPassword(password) : null, ALL_PERMISSIONS, normPhone ? new Date() : null, Boolean(password)],
        );
        console.log(`Created admin account for ${normEmail ?? normPhone}.`);
      }
    }

    // Development-only test accounts for the temporary sign-in (config.devSignIn). Never in production.
    if (process.env.NODE_ENV !== 'production' && (process.env.SMS_PROVIDER ?? 'console') === 'console') {
      for (const t of DEV_TEST_ACCOUNTS) {
        const phone = normalizePhone(t.phone);
        const done = await db.query(
          `INSERT INTO users (name, phone, role, permissions, phone_verified_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (phone) DO NOTHING`,
          [t.name, phone, t.role, []],
        );
        if (done.rowCount) console.log(`Created development test ${t.role.toLowerCase()} ${phone}.`);
      }
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed()
    .then(() => {
      console.log('Seed complete.');
      return pool.end();
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
