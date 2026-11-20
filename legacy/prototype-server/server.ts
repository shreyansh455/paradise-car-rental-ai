
import express, { type Response as ExpressResponse, type NextFunction } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import mongoose, { Schema } from 'mongoose';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*", // Allow all origins for production stability
    methods: ["GET", "POST"]
  }
});

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'paradise_core_secret_2025';

// --- DATABASE CONNECTION ---
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/paradise';
mongoose.connect(MONGODB_URI)
  .then(() => console.log('PARADISE CORE: Linked to Neural Database'))
  .catch(err => console.error('PARADISE CORE: Link Failure:', err));

// Increase payload limit to handle base64 images
app.use(express.json({ limit: '50mb' }) as any);

// --- CORS & HEADERS ---
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// --- REAL-TIME SIGNALING ---
io.on('connection', (socket) => {
  console.log('PARADISE SIGNAL: Client Connected', socket.id);

  socket.on('new_booking_signal', (data) => {
    // Broadcast to all admins (or specific room)
    io.emit('admin_alert', { type: 'NEW_BOOKING', ...data });
  });

  socket.on('disconnect', () => {
    console.log('PARADISE SIGNAL: Client Disconnected', socket.id);
  });
});

// --- MODELS ---
const UserSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['USER', 'ADMIN'], default: 'USER' },
  isVerified: { type: Boolean, default: false },
  address: String,
  city: String,
  status: { type: String, enum: ['ACTIVE', 'BLOCKED'], default: 'ACTIVE' },
  createdAt: { type: Number, default: Date.now }
});

UserSchema.set('toJSON', {
  virtuals: true,
  versionKey: false,
  transform: function (doc, ret) {
    delete ret._id;
    delete ret.password;
  }
});

const BookingSchema = new Schema({
  id: { type: String, unique: true },
  carId: String,
  userId: { type: String, required: true },
  customerName: String,
  customerPhone: String,
  customerEmail: String,
  customerAddress: String,
  pickupCity: String,
  pickupDate: String,
  dropDate: String,
  totalAmount: Number,
  rentalAmount: Number,
  gstAmount: Number,
  securityDeposit: Number,
  status: { 
    type: String, 
    enum: ['Pending Approval', 'Approved for Payment', 'Upcoming', 'Completed', 'Cancelled', 'Rejected'], 
    default: 'Pending Approval' 
  },
  verificationStatus: { type: String, enum: ['Pending', 'Verified', 'Rejected'], default: 'Pending' },
  rejectionReason: String,
  documents: {
    dlFront: String,
    dlBack: String,
    aadhaarFront: String,
    aadhaarBack: String
  },
  paymentId: String,
  timestamp: { type: Number, default: Date.now },
  neuralClearance: String
});

BookingSchema.set('toJSON', {
  virtuals: true,
  versionKey: false,
  transform: function (doc, ret) {
    delete ret._id;
  }
});

// OTP Schema for transient codes (Expires in 5 minutes)
const OtpSchema = new Schema({
  identifier: { type: String, required: true, index: true }, // email or phone
  codeHash: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 300 } // TTL: 300 seconds (5 mins)
});

const User = mongoose.model('User', UserSchema);
const Booking = mongoose.model('Booking', BookingSchema);
const OTP = mongoose.model('OTP', OtpSchema);

// --- HELPER FUNCTIONS ---
const generateNumericOTP = () => crypto.randomInt(1000, 9999).toString();

// --- AUTH MIDDLEWARE ---
const authenticate = (req: any, res: any, next: NextFunction) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    res.status(401).json({ error: 'Identity Token Missing' });
    return;
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    res.status(401).json({ error: 'Identity Compromised' });
  }
};

const isAdmin = (req: any, res: any, next: NextFunction) => {
  if (req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Command Clearance Required' });
    return;
  }
  next();
};

// --- AUTH ROUTES ---
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, phone, password, address, city } = req.body;
    
    const existing = await User.findOne({ $or: [{ email }, { phone }] });
    if (existing) return res.status(400).json({ error: 'User identity already exists' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = new User({ name, email, phone, password: hashedPassword, address, city });
    await user.save();
    
    const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET);
    res.status(201).json({ token, user });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: 'Registry Failure' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { identifier, password } = req.body;
    const user = await User.findOne({ $or: [{ email: identifier }, { phone: identifier }] });
    
    if (!user || !await bcrypt.compare(password, user.password)) {
      return res.status(401).json({ error: 'Credentials Rejected' });
    }
    
    const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET);
    res.json({ token, user });
  } catch (err) {
    res.status(500).json({ error: 'Auth System Error' });
  }
});

// --- OTP ENDPOINTS ---
app.post('/api/auth/otp/send', async (req, res) => {
  try {
    const { identifier } = req.body; // email or phone
    if (!identifier) return res.status(400).json({ error: 'Signal Target Missing' });

    const code = generateNumericOTP();
    const codeHash = await bcrypt.hash(code, 10);

    // Upsert OTP record
    await OTP.findOneAndUpdate(
      { identifier },
      { codeHash, createdAt: new Date() },
      { upsert: true, new: true }
    );

    // MOCK SENDING (Log to console in production if no SMS provider configured)
    console.log(`[PARADISE SIGNAL] OUTBOUND OTP for ${identifier}: ${code}`);
    
    // In a real scenario, you would integrate Twilio/SendGrid here.
    // await sendSms(identifier, code); 
    
    res.json({ success: true, message: 'Code Dispatched' });
  } catch (err) {
    console.error("OTP Error:", err);
    res.status(500).json({ error: 'Signal Transmission Failed' });
  }
});

app.post('/api/auth/otp/verify', async (req, res) => {
  try {
    const { identifier, code } = req.body;
    
    // 1. Verify OTP
    const otpRecord = await OTP.findOne({ identifier });
    if (!otpRecord) return res.status(400).json({ error: 'Signal Expired or Invalid' });

    const isValid = await bcrypt.compare(code, otpRecord.codeHash);
    if (!isValid) return res.status(400).json({ error: 'Invalid Handshake Code' });

    // 2. Find or Create User (Auto-provisioning)
    let user = await User.findOne({ $or: [{ email: identifier }, { phone: identifier }] });
    
    if (!user) {
       // Provision new user
       user = new User({
          name: 'Anonymous Operator',
          email: identifier.includes('@') ? identifier : `${identifier}@temp.paradise`,
          phone: identifier.includes('@') ? '0000000000' : identifier,
          password: await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10),
          isVerified: true
       });
       await user.save();
    }

    // 3. Generate Token
    const token = jwt.sign({ id: user.id, role: user.role }, JWT_SECRET);
    
    // 4. Cleanup OTP
    await OTP.deleteOne({ identifier });

    res.json({ token, user });
  } catch (err) {
    console.error("OTP Verify Error:", err);
    res.status(500).json({ error: 'Handshake Failed' });
  }
});

// --- BOOKING ROUTES ---
app.post('/api/bookings', authenticate, async (req: any, res) => {
  try {
    const booking = new Booking({
      ...req.body,
      userId: req.user.id,
      id: `BK-${Math.random().toString(36).substr(2, 6).toUpperCase()}`,
      status: 'Pending Approval'
    });
    await booking.save();
    
    // Real-time signal emit
    io.emit('admin_alert', { type: 'NEW_BOOKING', bookingId: booking.id });
    
    res.status(201).json(booking);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Mission Submission Failed' });
  }
});

app.get('/api/bookings/my', authenticate, async (req: any, res) => {
  try {
    const bookings = await Booking.find({ userId: req.user.id }).sort({ timestamp: -1 });
    res.json(bookings);
  } catch (err) {
    res.status(500).json({ error: 'Fetch Failed' });
  }
});

// --- ADMIN ROUTES ---
app.get('/api/admin/bookings/all', authenticate, isAdmin, async (req, res) => {
  try {
    const bookings = await Booking.find({}).sort({ timestamp: -1 });
    res.json(bookings);
  } catch (err) {
    res.status(500).json({ error: 'Fetch Failed' });
  }
});

app.get('/api/admin/bookings/pending', authenticate, isAdmin, async (req, res) => {
  const bookings = await Booking.find({ status: 'Pending Approval' });
  res.json(bookings);
});

app.put('/api/admin/bookings/:id/approve', authenticate, isAdmin, async (req, res) => {
  const booking = await Booking.findOneAndUpdate(
    { id: req.params.id },
    { status: 'Approved for Payment', verificationStatus: 'Verified' },
    { new: true }
  );
  io.emit('booking_update', { id: booking?.id, status: 'APPROVED' });
  res.json(booking);
});

app.put('/api/admin/bookings/:id/reject', authenticate, isAdmin, async (req, res) => {
  const booking = await Booking.findOneAndUpdate(
    { id: req.params.id },
    { status: 'Rejected', verificationStatus: 'Rejected', rejectionReason: req.body.reason },
    { new: true }
  );
  io.emit('booking_update', { id: booking?.id, status: 'REJECTED' });
  res.json(booking);
});

// --- PAYMENT GATEWAY (Mock) ---
app.post('/api/payment/create-order', authenticate, async (req, res) => {
  const { bookingId } = req.body;
  const booking = await Booking.findOne({ id: bookingId });
  
  if (!booking || booking.status !== 'Approved for Payment') {
    return res.status(403).json({ error: 'PAYMENT_LOCKED: Admin approval required.' });
  }

  // Finalize locally immediately for mock flow
  booking.status = 'Upcoming';
  booking.paymentId = `PAY-${Math.random().toString(36).substr(2, 9).toUpperCase()}`;
  await booking.save();

  res.json({ success: true, booking });
});

// Use httpServer.listen instead of app.listen
httpServer.listen(PORT, () => console.log(`PARADISE CORE: Operational on Port ${PORT}`));
