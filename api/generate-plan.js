// Vercel serverless function.
// Runs on the server only — API keys never reach the browser.
// Env vars needed (set in Vercel Project Settings, not here):
//   ANTHROPIC_API_KEY        — secret, used to call the AI
//   SUPABASE_URL              — same value as VITE_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY — secret, from Supabase Settings > API ("service_role")
//                               NEVER use the anon key here — service_role bypasses RLS
//                               and must never be exposed to the browser.

import { createClient } from "@supabase/supabase-js";

const DAILY_GENERATION_LIMIT = 15; // generations per user per rolling 24h (initial + check-ins combined)

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "method_not_allowed" });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!apiKey || !supabaseUrl || !serviceRoleKey) {
    return res.status(500).json({
      error: "missing_env",
      detail: "ANTHROPIC_API_KEY, SUPABASE_URL, and SUPABASE_SERVICE_ROLE_KEY must all be set.",
    });
  }

  // 1) ต้องมี token คนที่ล็อกอินจริงแนบมาด้วย — ไม่งั้นใครก็ยิง endpoint นี้ได้โดยไม่ต้องล็อกอิน
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "unauthorized", detail: "Missing access token." });
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) {
    return res.status(401).json({ error: "unauthorized", detail: "Invalid or expired session." });
  }
  const userId = userData.user.id;

  // 2) จำกัดจำนวนครั้งต่อวันต่อคน — กันคนล็อกอินแล้วกดรัวจนค่า AI บาน
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await supabaseAdmin
    .from("generation_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);

  if (countError) {
    return res.status(500).json({ error: "server_error", detail: "Could not check usage quota." });
  }
  if ((count || 0) >= DAILY_GENERATION_LIMIT) {
    return res.status(429).json({
      error: "rate_limited",
      detail: `Daily limit of ${DAILY_GENERATION_LIMIT} generations reached.`,
    });
  }

  const { system, message } = req.body || {};
  if (!system || !message) {
    return res.status(400).json({ error: "bad_request", detail: "system and message are required." });
  }

  try {
    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-5",
        max_tokens: 1000,
        system,
        messages: [{ role: "user", content: message }],
      }),
    });

    const data = await upstream.json();

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: "anthropic_error", detail: data });
    }

    // 3) นับใช้งานเฉพาะครั้งที่เรียก AI จริงสำเร็จ (ไม่นับ error ก่อนหน้านี้)
    await supabaseAdmin.from("generation_log").insert({ user_id: userId });

    return res.status(200).json(data);
  } catch (e) {
    return res.status(500).json({ error: "server_error", detail: String(e) });
  }
}
