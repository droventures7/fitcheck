import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { pool } from "../db.js";
import { redis } from "../cache.js";

const upload = multer({ dest: "uploads/" }); // writes to local disk (Fly volume)
const s3 = new S3Client({ region: process.env.AWS_REGION });
export const orders = Router();

orders.get("/:id", async (req, res) => {
  const cached = await redis.get(`order:${req.params.id}`);
  if (cached) return res.json(JSON.parse(cached));
  const { rows } = await pool.query("select * from orders where id = $1", [req.params.id]);
  await redis.set(`order:${req.params.id}`, JSON.stringify(rows[0]), "EX", 60);
  res.json(rows[0]);
});

orders.post("/:id/receipt", upload.single("file"), async (req, res) => {
  const body = fs.readFileSync(req.file.path);
  await s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: `receipts/${req.params.id}`, Body: body }));
  fs.unlinkSync(req.file.path);
  res.status(201).end();
});
