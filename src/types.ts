
export type City = 'RAJNANDGAON' | 'DURG' | 'BHILAI';

export enum CarType {
  HATCHBACK = 'Hatchback',
  SEDAN = 'Sedan',
  SUV = 'SUV',
  LUXURY = 'Luxury'
}

export enum FuelType {
  PETROL = 'Petrol',
  DIESEL = 'Diesel',
  ELECTRIC = 'Electric'
}

export enum TransmissionType {
  MANUAL = 'Manual',
  AUTOMATIC = 'Automatic'
}

export interface Car {
  id: string;
  name: string;
  brand: string;
  type: CarType;
  fuel: FuelType;
  transmission: TransmissionType;
  seats: number;
  pricePerDay: number;
  securityDeposit: number;
  image: string;
  available: boolean;
  features: string[];
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: 'USER' | 'ADMIN';
  isVerified: boolean;
  address?: string;
  city?: City;
  status: 'ACTIVE' | 'BLOCKED';
  createdAt: number;
}

export enum BookingStatus {
  PENDING_APPROVAL = 'Pending Approval',
  APPROVED_FOR_PAYMENT = 'Approved for Payment',
  UPCOMING = 'Upcoming',
  COMPLETED = 'Completed',
  CANCELLED = 'Cancelled',
  REJECTED = 'Rejected'
}

export enum DepositStatus {
  HELD = 'Held',
  REFUNDED = 'Refunded',
  DEDUCTED = 'Deducted'
}

export enum VerificationStatus {
  PENDING = 'Pending',
  VERIFIED = 'Verified',
  REJECTED = 'Rejected'
}

export interface Booking {
  id: string;
  carId: string;
  userId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerAddress: string;
  emergencyContact: string;
  pickupCity: City;
  pickupDate: string;
  dropDate: string;
  totalDays: number;
  rentalAmount: number;
  gstAmount: number;
  securityDeposit: number;
  totalAmount: number;
  status: BookingStatus;
  depositStatus: DepositStatus;
  verificationStatus: VerificationStatus;
  rejectionReason?: string;
  documents: {
    dlFront: string;
    dlBack: string;
    aadhaarFront: string;
    aadhaarBack: string;
  };
  paymentId?: string;
  razorpayOrderId?: string;
  razorpaySignature?: string;
  timestamp: number;
  neuralClearance?: string;
}
