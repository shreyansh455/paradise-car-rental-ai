
import express from "express";
import axios from "axios";
import Booking from "./Booking";

const router = express.Router();

router.post("/dynamic-price", async (req, res) => {
  try {
    const response = await axios.post("http://127.0.0.1:8000/predict", req.body);
    res.json(response.data);
  } catch (err) {
    res.status(500).json({ error: "AI Service Error" });
  }
});

router.post("/book", async (req, res) => {
  const booking = await Booking.create(req.body);
  res.json(booking);
});

export default router;
