
import mongoose from "mongoose";

const bookingSchema = new mongoose.Schema({
  carType: String,
  demand: Number,
  weekend: Boolean,
  availability: Number,
  price: Number,
  date: { type: Date, default: Date.now }
});

export default mongoose.model("Booking", bookingSchema);
