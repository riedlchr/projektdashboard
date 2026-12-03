import { put } from "@vercel/blob";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Write-Secret");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  if (req.headers["x-write-secret"] !== "caritas-einladungen-2026") {
    return res.status(403).json({ error: "Forbidden" });
  }

  try {
    const { filename, contentType, dataBase64 } = req.body || {};
    if (!filename || !dataBase64) {
      return res.status(400).json({ error: "filename and dataBase64 required" });
    }
    if (dataBase64.length > 7_000_000) {
      return res.status(413).json({ error: "Datei zu groß (max. ca. 5 MB)" });
    }
    const buffer = Buffer.from(dataBase64, "base64");
    const blob = await put("einladungen/" + Date.now() + "-" + filename, buffer, {
      access: "public",
      contentType: contentType || "application/octet-stream",
    });
    return res.status(200).json({ url: blob.url });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
