import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { pool } from "../db.js";

export const auth = Router();

auth.post("/login", async (req, res) => {
  const { email, password } = req.body;
  const { rows } = await pool.query("select id, password_hash from users where email = $1", [email]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) return res.status(401).end();
  res.json({ token: jwt.sign({ sub: rows[0].id }, process.env.JWT_SECRET, { expiresIn: "7d" }) });
});
