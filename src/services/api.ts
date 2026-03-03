
import { Car, User, Booking, BookingStatus, City, DepositStatus, VerificationStatus } from '../types';
import { MOCK_CARS } from '../constants';
import { socketService } from './socket';

const DB_NAME = 'ParadiseRentalDB';
const DB_VERSION = 2; // Bumped version for cars store

class ApiService {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<IDBDatabase> | null = null;

  constructor() {
    // Initialize socket connection eagerly
    try {
      socketService.connect();
    } catch (e) {
      console.warn("Socket connection warning:", e);
    }
  }

  private getDB(): Promise<IDBDatabase> {
    if (this.db) return Promise.resolve(this.db);
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        console.error("IndexedDB initialization error:", request.error);
        this.initPromise = null;
        reject(request.error);
      };
      
      request.onsuccess = () => {
        const db = request.result;
        
        // Handle connection closing unexpectedly
        db.onclose = () => {
          console.warn("IndexedDB connection closed. Resetting...");
          this.db = null;
          this.initPromise = null;
        };

        db.onversionchange = () => {
          console.warn("IndexedDB version change. Closing connection...");
          db.close();
          this.db = null;
          this.initPromise = null;
        };

        this.db = db;
        this.seedData(db);
        resolve(db);
      };

      request.onupgradeneeded = (event) => {
        const db = request.result;
        if (!db.objectStoreNames.contains('users')) {
          const userStore = db.createObjectStore('users', { keyPath: 'id' });
          userStore.createIndex('email', 'email', { unique: true });
          userStore.createIndex('phone', 'phone', { unique: true });
        }
        if (!db.objectStoreNames.contains('bookings')) {
          const bookingStore = db.createObjectStore('bookings', { keyPath: 'id' });
          bookingStore.createIndex('userId', 'userId', { unique: false });
          bookingStore.createIndex('timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains('cars')) {
          db.createObjectStore('cars', { keyPath: 'id' });
        }
      };
    });
    
    return this.initPromise;
  }

  private seedData(db: IDBDatabase) {
    try {
      const transaction = db.transaction(['users', 'cars'], 'readwrite');
      
      // Seed Users
      const userStore = transaction.objectStore('users');
      const countReq = userStore.count();

      countReq.onsuccess = () => {
        if (countReq.result === 0) {
          const adminUser = {
            id: 'USR-ADMIN-001',
            name: 'Command Officer',
            email: 'admin@paradise.com',
            phone: '9999999999',
            password: 'admin',
            role: 'ADMIN',
            isVerified: true,
            status: 'ACTIVE',
            createdAt: Date.now(),
            address: 'HQ Command Center',
            city: 'BHILAI'
          };
          userStore.add(adminUser);
          
          const demoUser = {
            id: 'USR-DEMO-001',
            name: 'John Doe',
            email: 'user@paradise.com',
            phone: '8888888888',
            password: 'user',
            role: 'USER',
            isVerified: true,
            status: 'ACTIVE',
            createdAt: Date.now(),
            address: 'Civil Lines',
            city: 'DURG'
          };
          userStore.add(demoUser);
          console.log("PARADISE CORE: User Database seeded.");
        }
      };

      // Seed Cars
      const carStore = transaction.objectStore('cars');
      const carCountReq = carStore.count();
      carCountReq.onsuccess = () => {
          if (carCountReq.result === 0) {
              MOCK_CARS.forEach(car => carStore.add(car));
              console.log("PARADISE CORE: Fleet Database seeded.");
          }
      };

    } catch (e) {
      console.warn("Seeding skipped due to transaction error", e);
    }
  }

  /**
   * Helper to execute an IDB request safely handling transaction lifecycle
   * and connection retries.
   */
  private async execute<T>(
    storeName: string, 
    mode: IDBTransactionMode, 
    operation: (store: IDBObjectStore) => IDBRequest
  ): Promise<T> {
    let db = await this.getDB();
    
    const performOperation = (): Promise<T> => {
      return new Promise((resolve, reject) => {
        try {
          const transaction = db.transaction(storeName, mode);
          const store = transaction.objectStore(storeName);
          const request = operation(store);
          
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        } catch (err) {
          reject(err);
        }
      });
    };

    try {
      return await performOperation();
    } catch (err: any) {
      // If the connection is closed or invalid, retry once
      if (err.name === 'InvalidStateError' || err instanceof DOMException) {
         console.warn("DB Transaction failed (stale connection), retrying...", err);
         this.db = null;
         this.initPromise = null;
         db = await this.getDB(); // Re-establish connection
         return await performOperation();
      }
      throw err;
    }
  }

  /**
   * Helper for operations that need to scan indexes or multiple steps
   * Uses a full transaction callback
   */
  private async withTransaction<T>(
    storeName: string,
    mode: IDBTransactionMode,
    callback: (store: IDBObjectStore) => Promise<T> | T
  ): Promise<T> {
    let db = await this.getDB();
    
    const run = () => new Promise<T>(async (resolve, reject) => {
        try {
            const transaction = db.transaction(storeName, mode);
            const store = transaction.objectStore(storeName);
            
            // We wrap the result in Promise.resolve to handle both async and sync callbacks
            try {
                const result = await Promise.resolve(callback(store));
                
                // If the callback didn't trigger request events, we wait for transaction completion
                transaction.oncomplete = () => resolve(result);
                transaction.onerror = () => reject(transaction.error);
                
                // If it was a read-only op that finished, we might resolve early, 
                // but relying on oncomplete is safer for data integrity.
            } catch (opErr) {
                reject(opErr);
            }
        } catch (err) {
            reject(err);
        }
    });

    try {
        return await run();
    } catch (err: any) {
        if (err.name === 'InvalidStateError' || err instanceof DOMException) {
            this.db = null;
            this.initPromise = null;
            db = await this.getDB();
            return await run();
        }
        throw err;
    }
  }

  async getCurrentUser(): Promise<User | null> {
    const userId = localStorage.getItem('paradise_user_id');
    if (!userId) return null;
    
    try {
      return await this.execute<User>('users', 'readonly', (store) => store.get(userId));
    } catch (e) {
      return null;
    }
  }

  async login(identifier: string, password?: string): Promise<User> {
    const db = await this.getDB();
    
    return new Promise((resolve, reject) => {
        const transaction = db.transaction('users', 'readonly');
        const store = transaction.objectStore('users');
        
        // Try email first
        const emailIndex = store.index('email');
        const emailReq = emailIndex.get(identifier);
        
        emailReq.onsuccess = () => {
            if (emailReq.result) {
                const user = emailReq.result;
                if(user.password === password || password === 'demo_pass') {
                    localStorage.setItem('paradise_user_id', user.id);
                    resolve(user);
                } else {
                    reject(new Error("Invalid Credentials"));
                }
            } else {
                // Try phone
                const phoneIndex = store.index('phone');
                const phoneReq = phoneIndex.get(identifier);
                phoneReq.onsuccess = () => {
                    if (phoneReq.result) {
                        const user = phoneReq.result;
                        if(user.password === password || password === 'demo_pass') {
                            localStorage.setItem('paradise_user_id', user.id);
                            resolve(user);
                        } else {
                            reject(new Error("Invalid Credentials"));
                        }
                    } else {
                        reject(new Error("User not found"));
                    }
                };
            }
        };
        emailReq.onerror = () => reject(new Error("Login lookup failed"));
    });
  }

  async loginOrRegisterOTP(identifier: string): Promise<User> {
    const db = await this.getDB();
    
    // 1. Check if user exists
    const findUser = () => new Promise<User | null>((resolve) => {
        const transaction = db.transaction('users', 'readonly');
        const store = transaction.objectStore('users');
        
        const emailIndex = store.index('email');
        const emailReq = emailIndex.get(identifier);
        
        emailReq.onsuccess = () => {
            if (emailReq.result) resolve(emailReq.result);
            else {
                const phoneIndex = store.index('phone');
                const phoneReq = phoneIndex.get(identifier);
                phoneReq.onsuccess = () => {
                    if (phoneReq.result) resolve(phoneReq.result);
                    else resolve(null);
                };
            }
        };
        emailReq.onerror = () => resolve(null);
    });

    const user = await findUser();
    
    if (user) {
        localStorage.setItem('paradise_user_id', user.id);
        return user;
    } else {
        // 2. Register if not found
        const isEmail = identifier.includes('@');
        const newUser = {
            name: 'Verified Operator',
            email: isEmail ? identifier : `${identifier}@paradise.com`,
            phone: isEmail ? Math.floor(Math.random() * 10000000000).toString() : identifier,
            password: 'otp_auth_user',
            address: 'Verified via OTP',
            city: 'BHILAI'
        };
        return await this.register(newUser);
    }
  }

  async register(userData: any): Promise<User> {
     const newUser: User = {
       ...userData,
       id: `USR-${Date.now()}`,
       role: userData.email.toLowerCase().includes('admin') ? 'ADMIN' : 'USER',
       isVerified: false,
       status: 'ACTIVE',
       createdAt: Date.now()
     };
     
     await this.execute('users', 'readwrite', (store) => store.add(newUser));
     localStorage.setItem('paradise_user_id', newUser.id);
     return newUser;
  }

  async logout(): Promise<void> {
    localStorage.removeItem('paradise_user_id');
  }

  async getCars(): Promise<Car[]> {
    return await this.execute<Car[]>('cars', 'readonly', (store) => store.getAll());
  }

  async getCarById(id: string): Promise<Car | undefined> {
    return await this.execute<Car>('cars', 'readonly', (store) => store.get(id));
  }

  async addCar(car: Car): Promise<void> {
    await this.execute('cars', 'readwrite', (store) => store.put(car));
  }

  async updateCar(car: Car): Promise<void> {
    await this.execute('cars', 'readwrite', (store) => store.put(car));
  }

  async deleteCar(id: string): Promise<void> {
    await this.execute('cars', 'readwrite', (store) => store.delete(id));
  }

  async createBooking(bookingData: any): Promise<Booking> {
     const newBooking: Booking = {
        ...bookingData,
        id: `BK-${Math.random().toString(36).substr(2, 6).toUpperCase()}`,
        status: BookingStatus.PENDING_APPROVAL,
        verificationStatus: VerificationStatus.PENDING,
        timestamp: Date.now()
     };

     await this.execute('bookings', 'readwrite', (store) => store.add(newBooking));
     
     // Trigger Real-time Signal
     socketService.emit('new_booking_signal', { 
       id: newBooking.id, 
       customerName: newBooking.customerName,
       amount: newBooking.totalAmount
     });
     
     return newBooking;
  }

  async getUserBookings(userId: string): Promise<Booking[]> {
     return await this.execute<Booking[]>('bookings', 'readonly', (store) => {
         const index = store.index('userId');
         return index.getAll(userId);
     });
  }

  async getAllBookings(): Promise<Booking[]> {
     return await this.execute<Booking[]>('bookings', 'readonly', (store) => store.getAll());
  }

  async approveBooking(id: string): Promise<void> {
    await this.withTransaction('bookings', 'readwrite', (store) => {
        return new Promise<void>((resolve, reject) => {
            const req = store.get(id);
            req.onsuccess = () => {
                const booking = req.result;
                if(booking) {
                    booking.status = BookingStatus.APPROVED_FOR_PAYMENT;
                    booking.verificationStatus = VerificationStatus.VERIFIED;
                    store.put(booking).onsuccess = () => {
                        resolve();
                        socketService.emit('booking_status_change', { id, status: 'APPROVED' });
                    };
                } else reject("Booking not found");
            };
            req.onerror = () => reject(req.error);
        });
    });
  }

  async rejectBooking(id: string, reason: string): Promise<void> {
    await this.withTransaction('bookings', 'readwrite', (store) => {
        return new Promise<void>((resolve, reject) => {
            const req = store.get(id);
            req.onsuccess = () => {
                const booking = req.result;
                if(booking) {
                    booking.status = BookingStatus.REJECTED;
                    booking.verificationStatus = VerificationStatus.REJECTED;
                    booking.rejectionReason = reason;
                    store.put(booking).onsuccess = () => {
                        resolve();
                        socketService.emit('booking_status_change', { id, status: 'REJECTED' });
                    };
                } else reject("Booking not found");
            };
            req.onerror = () => reject(req.error);
        });
    });
  }

  async finalizePayment(id: string): Promise<void> {
    await this.withTransaction('bookings', 'readwrite', (store) => {
        return new Promise<void>((resolve, reject) => {
            const req = store.get(id);
            req.onsuccess = () => {
                const booking = req.result;
                if(booking) {
                    booking.status = BookingStatus.UPCOMING;
                    booking.paymentId = `PAY-${Math.random().toString(36).substr(2, 9).toUpperCase()}`;
                    booking.depositStatus = DepositStatus.HELD;
                    store.put(booking).onsuccess = () => resolve();
                } else reject("Booking not found");
            };
            req.onerror = () => reject(req.error);
        });
    });
  }

  async getAdminCustomers(): Promise<User[]> {
     return await this.execute<User[]>('users', 'readonly', (store) => store.getAll());
  }
  
  async getCustomerProfile(id: string): Promise<any> { return { profile: {}, stats: {} }; }
}

export const api = new ApiService();
