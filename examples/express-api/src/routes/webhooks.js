import express, { Router } from "express";
import Stripe from "stripe";
import { pool } from "../db.js";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
export const webhooks = Router();

webhooks.post("/stripe", express.raw({ type: "application/json" }), async (req, res) => {
  const event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET);
  if (event.type === "checkout.session.completed") {
    await pool.query("update orders set status = 'paid' where stripe_session = $1", [event.data.object.id]);
  }
  res.json({ received: true });
});
