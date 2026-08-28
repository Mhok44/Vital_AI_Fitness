import { useState, useEffect, useCallback } from "react";
import {
  Activity, Flame, TrendingUp, RotateCcw, Sparkles, Check, ChevronRight,
  Lock, Crown, CalendarDays, Flag, Gift, BarChart3,
  LogOut, ShieldCheck, Mail, KeyRound, AlertTriangle, ShieldAlert,
} from "lucide-react";
import generatePayload from "promptpay-qr";
import QRCode from "qrcode";
import { PROMPTPAY_ID, MONTHLY_PRICE, ANNUAL_PRICE, BRAND_NAME, CONTACT_EMAIL } from "./config.js";
import { supabase, supabaseConfigured } from "./lib/supabaseClient.js";

/* ---------------------------------------------------------
   VITAL. — AI body-transformation engine (standalone build)
   3 tiers: free / monthly / annual — each schema-differentiated
--------------------------------------------------------- */

const C = {
  bg: "#EEF2ED",
  panel: "#FFFFFF",
  ink: "#10241C",
  inkSoft: "#4B5D53",
  inkFaint: "#8A9A90",
  line: "#CBD6CE",
  pulse: "#FF4F32",
  pulseDeep: "#D93A22",
  gold: "#B4892F",
};
const F_DISPLAY = "'Kanit', sans-serif";
const F_BODY = "'Sarabun', sans-serif";
const F_MONO = "'IBM Plex Mono', monospace";

const GOALS = ["ลดไขมัน", "เพิ่มกล้ามเนื้อ", "สุขภาพทั่วไป"];
const ACTIVITIES = ["น้อย", "ปานกลาง", "มาก"];
const EXPERIENCE = ["มือใหม่", "มีประสบการณ์"];
const FEELINGS = ["ทำได้ดี ยังมีแรง", "พอไหว ปกติ", "ฝืนๆ เหนื่อยกว่าที่คิด"];

const TIERS = {
  free: { label: "ฟรี", icon: Gift, price: 0, priceLabel: "0 บาท" },
  monthly: { label: "รายเดือน", icon: Sparkles, price: MONTHLY_PRICE, priceLabel: `${MONTHLY_PRICE} บาท/เดือน` },
  annual: { label: "รายปี", icon: Crown, price: ANNUAL_PRICE, priceLabel: `${ANNUAL_PRICE} บาท/ปี` },
};

function calcEstimate(p) {
  const w = parseFloat(p.weight), h = parseFloat(p.height), a = parseFloat(p.age);
  if (!w || !h || !a || w <= 0 || h <= 0 || a <= 0) return null;
  let bmr;
  if (p.gender === "ชาย") bmr = 10 * w + 6.25 * h - 5 * a + 5;
  else if (p.gender === "หญิง") bmr = 10 * w + 6.25 * h - 5 * a - 161;
  else bmr = 10 * w + 6.25 * h - 5 * a - 78;
  const actMap = { "น้อย": 1.2, "ปานกลาง": 1.55, "มาก": 1.75 };
  const tdee = bmr * (actMap[p.activity] || 1.375);
  let target = tdee;
  if (p.goal === "ลดไขมัน") target = tdee - 500;
  else if (p.goal === "เพิ่มกล้ามเนื้อ") target = tdee + 300;
  const floor = p.gender === "ชาย" ? 1500 : p.gender === "หญิง" ? 1200 : 1350;
  target = Math.max(target, floor);
  return { bmr: Math.round(bmr), tdee: Math.round(tdee), target: Math.round(target), floor };
}

function parseAIJSON(text) {
  const match = text.match(/\{[\s\S]*\}/);
  const jsonStr = match ? match[0] : text;
  return JSON.parse(jsonStr);
}

const SCHEMA_BY_TIER = {
  free:
    '{"greeting":string,"calories":number,"protein_g":number,"carbs_g":number,"fat_g":number,' +
    '"sample_day":{"day":string,"focus":string,"detail":string},"sample_meal":string,' +
    '"tips":[string],"progress_note":string,"note":string,"upgrade_hint":string}',
  monthly:
    '{"greeting":string,"calories":number,"protein_g":number,"carbs_g":number,"fat_g":number,' +
    '"week":[{"day":string,"focus":string,"detail":string}] (7 รายการ),' +
    '"meals":{"breakfast":string,"lunch":string,"dinner":string,"snack":string},' +
    '"tips":[string,string,string],"progress_note":string,"note":string}',
  annual:
    '{"greeting":string,"calories":number,"protein_g":number,"carbs_g":number,"fat_g":number,' +
    '"week":[{"day":string,"focus":string,"detail":string}] (7 รายการ),' +
    '"meals":{"breakfast":[string,string],"lunch":[string,string],"dinner":[string,string],"snack":[string,string]},' +
    '"tips":[string],' +
    '"phases":[{"label":string,"focus":string}] (3 รายการ ครอบคลุม 1 ปี),' +
    '"progress_note":string,"note":string}',
};

const TIER_RULES = {
  free: "นี่คือแพ็กเกจฟรี ให้เฉพาะตัวอย่าง 1 วันและเมนูตัวอย่าง 1 มื้อเท่านั้น ห้ามให้แผนเต็ม 7 วัน upgrade_hint ให้เป็นประโยคชวนอัปเกรดสั้นๆ ไม่เกิน 15 คำ ระบุเหตุผลที่ควรอัปเกรดเป็นแพ็กเกจเสียเงิน",
  monthly: "detail แต่ละวันไม่เกิน 12 คำ meals แต่ละมื้อไม่เกิน 10 คำ",
  annual: "detail แต่ละวันไม่เกิน 10 คำ meals แต่ละตัวเลือกเป็นแค่ชื่อเมนูสั้นๆ ไม่เกิน 4 คำ (2 ตัวเลือกต่อมื้อ) tips มี 1 ข้อพอ phases มี 3 ช่วง แต่ละช่วง label สั้นมาก (เช่น เดือน 1-4) focus ไม่เกิน 8 คำ",
};

async function callVitalAPI(systemPrompt, userMsg, isRetry) {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (!accessToken) throw new Error("no_session");

  const res = await fetch("/api/generate-plan", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ system: systemPrompt, message: userMsg }),
  });
  if (res.status === 429) throw new Error("rate_limited");
  if (res.status === 401) throw new Error("no_session");
  if (!res.ok) throw new Error("api_error");
  const data = await res.json();
  if (data.stop_reason === "max_tokens") {
    if (isRetry) throw new Error("truncated");
    // Model overshot the length budget — retry once with a harder cap.
    const stricterSystem = systemPrompt + " คำตอบก่อนหน้ายาวเกินไปจนถูกตัดกลางคัน รอบนี้ต้องสั้นกว่านี้มาก ตัดรายละเอียดที่ไม่จำเป็นออกทั้งหมด";
    return callVitalAPI(stricterSystem, userMsg, true);
  }
  const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return parseAIJSON(text);
}

function buildSystemPrompt(tier, estimate) {
  return (
    "คุณคือระบบวางแผนออกกำลังกายและโภชนาการเบื้องต้น ตอบกลับเป็น JSON เท่านั้น ห้ามมีข้อความอื่นนอก JSON ห้ามใส่ code fence ต้องตรงตาม schema นี้เป๊ะ: " +
    SCHEMA_BY_TIER[tier] +
    ` กติกา: แคลอรี่ห้ามต่ำกว่า ${estimate ? estimate.floor : 1300} kcal ไม่ว่ากรณีใด ใช้ TDEE โดยประมาณ ${estimate ? estimate.tdee : "ไม่ทราบ"} kcal เป็นฐาน ปรับได้ตามเป้าหมายและข้อจำกัดการกิน เขียนทุกข้อความเป็นภาษาไทย กระชับที่สุดเพราะพื้นที่ตอบจำกัดมาก ${TIER_RULES[tier]} ห้ามตอบยาวรวมเกินประมาณ 600 คำเด็ดขาด เพราะระบบจะตัดคำตอบทิ้งกลางคันจน JSON เสียหายถ้ายาวเกินไป note ต้องเตือนสั้นๆ ว่านี่ไม่ใช่คำแนะนำทางการแพทย์ ควรปรึกษาแพทย์หรือนักโภชนาการหากมีโรคประจำตัว ถ้าเป็นการสร้างแผนครั้งแรก ให้ progress_note เป็นค่าว่าง`
  );
}

function useGoogleFonts() {
  useEffect(() => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href =
      "https://fonts.googleapis.com/css2?family=Kanit:wght@500;600;700&family=Sarabun:wght@400;500;600&family=IBM+Plex+Mono:wght@500;600&display=swap";
    document.head.appendChild(link);
    return () => document.head.removeChild(link);
  }, []);
}

function Field({ label, children }) {
  return (
    <label className="block mb-4">
      <span className="block text-xs uppercase tracking-wide mb-1.5" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
        {label}
      </span>
      {children}
    </label>
  );
}

const inputStyle = { fontFamily: F_BODY, color: C.ink, borderColor: C.line, background: "#FAFCFA" };

function TextInput(props) {
  return (
    <input
      {...props}
      className="w-full px-3 py-2.5 rounded-lg border text-[15px] outline-none focus:ring-2 transition"
      style={{ ...inputStyle, "--tw-ring-color": C.pulse }}
    />
  );
}

function SelectInput({ options, ...props }) {
  return (
    <select
      {...props}
      className="w-full px-3 py-2.5 rounded-lg border text-[15px] outline-none focus:ring-2 transition appearance-none"
      style={{ ...inputStyle, "--tw-ring-color": C.pulse }}
    >
      {options.map((o) => (
        <option key={o} value={o}>{o}</option>
      ))}
    </select>
  );
}

function LiveSlip({ estimate }) {
  return (
    <div className="relative rounded-2xl border overflow-hidden" style={{ background: C.panel, borderColor: C.line }}>
      <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-dashed" style={{ borderColor: C.line }}>
        <span className="text-xs tracking-widest uppercase" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
          Vitals Preview
        </span>
        <span className="flex items-center gap-1.5">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-60" style={{ background: C.pulse }} />
            <span className="relative inline-flex rounded-full h-2 w-2" style={{ background: C.pulse }} />
          </span>
          <span className="text-xs" style={{ color: C.pulse, fontFamily: F_MONO }}>LIVE</span>
        </span>
      </div>
      <div className="px-5 py-4">
        {estimate ? (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <div className="text-[11px]" style={{ color: C.inkFaint, fontFamily: F_MONO }}>BMR</div>
              <div className="text-xl font-semibold" style={{ color: C.ink, fontFamily: F_MONO }}>{estimate.bmr}</div>
            </div>
            <div>
              <div className="text-[11px]" style={{ color: C.inkFaint, fontFamily: F_MONO }}>TDEE</div>
              <div className="text-xl font-semibold" style={{ color: C.ink, fontFamily: F_MONO }}>{estimate.tdee}</div>
            </div>
            <div>
              <div className="text-[11px]" style={{ color: C.inkFaint, fontFamily: F_MONO }}>เป้าหมาย</div>
              <div className="text-xl font-semibold" style={{ color: C.pulseDeep, fontFamily: F_MONO }}>{estimate.target}</div>
            </div>
          </div>
        ) : (
          <p className="text-sm" style={{ color: C.inkFaint, fontFamily: F_BODY }}>
            กรอกอายุ ส่วนสูง น้ำหนัก เพื่อดูค่าประมาณแบบเรียลไทม์
          </p>
        )}
      </div>
      <div className="px-5 py-3 text-[11px] border-t" style={{ borderColor: C.line, color: C.inkFaint, fontFamily: F_BODY }}>
        ตัวเลขนี้คือค่าประมาณเบื้องต้น — แผนเต็มจาก AI จะละเอียดกว่านี้
      </div>
    </div>
  );
}

function Scanner() {
  return (
    <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
      <style>{`
        @keyframes vscan { 0% { top: -10%; opacity: 0; } 15% { opacity: 1; } 85% { opacity: 1; } 100% { top: 110%; opacity: 0; } }
        .scan-line { animation: vscan 1.6s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .scan-line { animation: none !important; } }
      `}</style>
      <div className="relative w-40 h-52 rounded-xl border overflow-hidden mb-6" style={{ borderColor: C.line, background: C.panel }}>
        <div className="scan-line absolute left-0 w-full h-0.5" style={{ background: C.pulse }} />
        <div className="p-4 space-y-2 opacity-40">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-2 rounded" style={{ background: C.line, width: `${60 + (i % 3) * 12}%` }} />
          ))}
        </div>
      </div>
      <p style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-lg font-medium">กำลังวิเคราะห์และออกแบบแผนของคุณ</p>
      <p style={{ fontFamily: F_BODY, color: C.inkFaint }} className="text-sm mt-1">ใช้เวลาไม่กี่วินาที...</p>
    </div>
  );
}

function TierPicker({ onSelect }) {
  const cards = [
    { key: "free", bullets: ["ตัวอย่างแผน 1 วัน", "เมนูตัวอย่าง 1 มื้อ", "ไม่มีเช็คอิน"] },
    { key: "monthly", bullets: ["แผนเต็ม 7 วัน", "เมนูครบ 4 มื้อ/วัน", "เช็คอินรายสัปดาห์ ปรับแผนอัตโนมัติ"] },
    { key: "annual", bullets: ["ทุกอย่างในรายเดือน", "เมนูให้เลือก 2 ตัวเลือก/มื้อ", "ปฏิทินรายสัปดาห์ + roadmap รายปี + กราฟน้ำหนัก"] },
  ];
  return (
    <div className="max-w-5xl mx-auto px-5 pt-6 pb-16">
      <h2 style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-2xl font-semibold text-center mb-2">
        เลือกแพ็กเกจของคุณ
      </h2>
      <p className="text-sm text-center mb-8" style={{ color: C.inkFaint, fontFamily: F_BODY }}>
        เริ่มฟรีได้เลย หรืออัปเกรดเพื่อปลดล็อกแผนเต็มและฟีเจอร์ที่มากขึ้น
      </p>
      <div className="grid md:grid-cols-3 gap-4">
        {cards.map(({ key, bullets }) => {
          const tier = TIERS[key];
          const Icon = tier.icon;
          const featured = key === "annual";
          return (
            <div
              key={key}
              className="rounded-2xl border p-5 flex flex-col"
              style={{
                background: featured ? C.ink : C.panel,
                borderColor: featured ? C.gold : C.line,
                borderWidth: featured ? 2 : 1,
              }}
            >
              <Icon size={20} style={{ color: featured ? C.gold : C.pulse, marginBottom: 10 }} />
              <h3 style={{ fontFamily: F_DISPLAY, color: featured ? "#F4F8F5" : C.ink }} className="text-lg font-semibold mb-1">
                {tier.label}
              </h3>
              <p style={{ fontFamily: F_MONO, color: featured ? C.gold : C.pulseDeep }} className="text-sm mb-4">
                {tier.priceLabel}
              </p>
              <ul className="space-y-1.5 mb-6 flex-1">
                {bullets.map((b) => (
                  <li key={b} className="flex gap-1.5 text-xs items-start" style={{ color: featured ? "#C9D6CD" : C.inkSoft, fontFamily: F_BODY }}>
                    <Check size={13} style={{ color: featured ? C.gold : C.pulse, marginTop: 2, flexShrink: 0 }} /> {b}
                  </li>
                ))}
              </ul>
              <button
                onClick={() => onSelect(key)}
                className="w-full rounded-lg py-2.5 font-medium text-sm transition"
                style={{
                  background: featured ? C.gold : key === "free" ? C.bg : C.pulse,
                  color: featured ? C.ink : key === "free" ? C.ink : "#fff",
                  fontFamily: F_DISPLAY,
                }}
              >
                {key === "free" ? "เริ่มใช้ฟรี" : "เลือกแพ็กเกจนี้"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Payment({ tierKey, onPaid, onBack }) {
  const [qrUrl, setQrUrl] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const tier = TIERS[tierKey];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const payload = generatePayload(PROMPTPAY_ID, { amount: tier.price });
        const url = await QRCode.toDataURL(payload, { margin: 1, width: 240 });
        if (!cancelled) setQrUrl(url);
      } catch (e) {
        // PROMPTPAY_ID likely still the placeholder
      }
    })();
    return () => { cancelled = true; };
  }, [tierKey, tier.price]);

  return (
    <div className="max-w-md mx-auto px-5 pt-6 pb-16">
      <button onClick={onBack} className="text-xs mb-4" style={{ color: C.inkFaint, fontFamily: F_BODY }}>← กลับไปเลือกแพ็กเกจ</button>
      <div className="rounded-2xl border p-6 text-center" style={{ background: C.panel, borderColor: C.line }}>
        <Lock size={20} style={{ color: C.gold, margin: "0 auto 12px" }} />
        <h2 style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-xl font-semibold mb-2">
          สมัครแพ็กเกจ{tier.label}
        </h2>
        <p className="text-sm mb-5" style={{ color: C.inkSoft, fontFamily: F_BODY }}>
          {tier.priceLabel} — AI ออกแผนให้ทันทีตามสิทธิ์ของแพ็กเกจนี้
        </p>

        {qrUrl ? (
          <img src={qrUrl} alt="PromptPay QR" className="mx-auto rounded-xl border mb-4" style={{ borderColor: C.line }} />
        ) : (
          <div className="text-xs mb-4 p-4 rounded-lg" style={{ background: "#FBF6EC", color: C.gold, fontFamily: F_BODY }}>
            ยังไม่ได้ตั้งค่าเบอร์พร้อมเพย์ — แก้ไขไฟล์ src/config.js แล้วใส่เบอร์จริงก่อน deploy
          </div>
        )}

        <p className="text-xs mb-6" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
          สแกนจ่ายผ่านแอปธนาคาร — {tier.priceLabel}
        </p>

        <button
          onClick={() => { setConfirming(true); setTimeout(() => onPaid(), 400); }}
          disabled={confirming}
          className="w-full rounded-lg py-3.5 font-medium text-sm flex items-center justify-center gap-1.5 transition disabled:opacity-60"
          style={{ background: C.pulse, color: "#fff", fontFamily: F_DISPLAY }}
        >
          {confirming ? "กำลังปลดล็อก..." : "ฉันชำระเงินแล้ว ปลดล็อกแผน"}
        </button>
        <p className="text-[11px] mt-3" style={{ color: C.inkFaint, fontFamily: F_BODY }}>
          ระบบยืนยันด้วยตัวเองในเวอร์ชันนี้ — ต่อ payment gateway ในขั้นถัดไปเพื่อยืนยันอัตโนมัติ
        </p>
      </div>
    </div>
  );
}

function VitalsBar({ plan }) {
  return (
    <div className="rounded-2xl p-5 mb-5" style={{ background: C.ink }}>
      <p style={{ fontFamily: F_BODY, color: "#DCE6DF" }} className="text-sm mb-3">{plan.greeting}</p>
      <div className="grid grid-cols-4 gap-2">
        {[["kcal", plan.calories], ["โปรตีน", plan.protein_g + "g"], ["คาร์บ", plan.carbs_g + "g"], ["ไขมัน", plan.fat_g + "g"]].map(
          ([label, val]) => (
            <div key={label}>
              <div className="text-[10px] uppercase" style={{ color: "#8FA69A", fontFamily: F_MONO }}>{label}</div>
              <div className="text-lg font-semibold" style={{ color: "#F4F8F5", fontFamily: F_MONO }}>{val}</div>
            </div>
          )
        )}
      </div>
    </div>
  );
}

function FreePlanView({ plan, onUpgrade }) {
  return (
    <div className="max-w-2xl mx-auto px-4 pb-16">
      <VitalsBar plan={plan} />
      <div className="mb-6">
        <h3 className="text-sm uppercase tracking-wide mb-2 flex items-center gap-1.5" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
          <Activity size={14} /> ตัวอย่างวันฝึก
        </h3>
        <div className="rounded-2xl border p-4" style={{ borderColor: C.line, background: C.panel }}>
          <span className="text-xs font-semibold rounded-md px-2 py-1" style={{ background: C.bg, color: C.ink, fontFamily: F_MONO }}>
            {plan.sample_day?.day}
          </span>
          <div className="text-sm font-medium mt-2" style={{ color: C.ink, fontFamily: F_BODY }}>{plan.sample_day?.focus}</div>
          <div className="text-sm" style={{ color: C.inkFaint, fontFamily: F_BODY }}>{plan.sample_day?.detail}</div>
        </div>
      </div>
      <div className="mb-6">
        <h3 className="text-sm uppercase tracking-wide mb-2 flex items-center gap-1.5" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
          <Flame size={14} /> ตัวอย่างมื้ออาหาร
        </h3>
        <div className="rounded-xl border p-3" style={{ borderColor: C.line, background: C.panel }}>
          <div className="text-sm" style={{ color: C.ink, fontFamily: F_BODY }}>{plan.sample_meal}</div>
        </div>
      </div>
      {plan.tips?.length > 0 && (
        <ul className="space-y-2 mb-6">
          {plan.tips.map((t, i) => (
            <li key={i} className="flex gap-2 text-sm items-start" style={{ color: C.ink, fontFamily: F_BODY }}>
              <Check size={16} style={{ color: C.pulse, marginTop: 2, flexShrink: 0 }} /> {t}
            </li>
          ))}
        </ul>
      )}
      {plan.note ? <p className="text-xs mb-6" style={{ color: C.inkFaint, fontFamily: F_BODY }}>{plan.note}</p> : null}

      <div className="rounded-2xl border-2 border-dashed p-5 text-center" style={{ borderColor: C.gold, background: "#FEFCF7" }}>
        <Crown size={20} style={{ color: C.gold, margin: "0 auto 10px" }} />
        <p className="text-sm font-medium mb-1" style={{ color: C.ink, fontFamily: F_DISPLAY }}>
          {plan.upgrade_hint || "อยากได้แผนเต็ม 7 วันพร้อมเช็คอินรายสัปดาห์?"}
        </p>
        <button
          onClick={onUpgrade}
          className="mt-3 rounded-lg px-5 py-2.5 text-sm font-medium"
          style={{ background: C.gold, color: C.ink, fontFamily: F_DISPLAY }}
        >
          ดูแพ็กเกจที่ใช่สำหรับคุณ
        </button>
      </div>
    </div>
  );
}

function WeekCalendar({ week }) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
      {week?.map((d, i) => (
        <div
          key={d.day + i}
          className="rounded-xl border p-3 flex-shrink-0"
          style={{ width: 132, borderColor: C.line, background: C.panel }}
        >
          <span className="text-[11px] font-semibold rounded px-1.5 py-0.5" style={{ background: C.ink, color: "#F4F8F5", fontFamily: F_MONO }}>
            {d.day}
          </span>
          <div className="text-xs font-medium mt-2" style={{ color: C.ink, fontFamily: F_BODY }}>{d.focus}</div>
          <div className="text-[11px] mt-0.5" style={{ color: C.inkFaint, fontFamily: F_BODY }}>{d.detail}</div>
        </div>
      ))}
    </div>
  );
}

function PhaseRoadmap({ phases }) {
  if (!phases?.length) return null;
  return (
    <div className="mb-6">
      <h3 className="text-sm uppercase tracking-wide mb-3 flex items-center gap-1.5" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
        <Flag size={14} /> Roadmap รายปี
      </h3>
      <div className="rounded-2xl border p-4" style={{ borderColor: C.line, background: C.panel }}>
        {phases.map((p, i) => (
          <div key={i} className="flex gap-3 items-start" style={{ paddingBottom: i < phases.length - 1 ? 14 : 0 }}>
            <div className="flex flex-col items-center flex-shrink-0">
              <div className="w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-semibold" style={{ background: C.gold, color: C.ink, fontFamily: F_MONO }}>
                {i + 1}
              </div>
              {i < phases.length - 1 && <div className="w-px flex-1 mt-1" style={{ background: C.line, minHeight: 24 }} />}
            </div>
            <div>
              <div className="text-xs font-semibold" style={{ color: C.pulseDeep, fontFamily: F_MONO }}>{p.label}</div>
              <div className="text-sm" style={{ color: C.ink, fontFamily: F_BODY }}>{p.focus}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function WeightTrend({ history }) {
  if (!history || history.length < 2) return null;
  const weights = history.map((h) => parseFloat(h.weight)).filter((w) => !isNaN(w));
  if (weights.length < 2) return null;
  const min = Math.min(...weights), max = Math.max(...weights);
  const range = max - min || 1;
  return (
    <div className="mb-6">
      <h3 className="text-sm uppercase tracking-wide mb-2 flex items-center gap-1.5" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
        <BarChart3 size={14} /> แนวโน้มน้ำหนัก
      </h3>
      <div className="rounded-2xl border p-4 flex items-end gap-2" style={{ borderColor: C.line, background: C.panel, height: 100 }}>
        {history.map((h, i) => {
          const w = parseFloat(h.weight);
          const heightPct = isNaN(w) ? 10 : 20 + ((w - min) / range) * 60;
          return (
            <div key={i} className="flex-1 flex flex-col items-center justify-end h-full">
              <div className="w-full rounded-t" style={{ height: `${heightPct}%`, background: C.pulse, minHeight: 6 }} />
              <span className="text-[9px] mt-1" style={{ color: C.inkFaint, fontFamily: F_MONO }}>{h.weight}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PaidPlanView({ tier, plan, profile, history, onCheckin, checkinState, checkinErrorMsg, checkinFields, setCheckinFields, onReset }) {
  const isAnnual = tier === "annual";
  return (
    <div className="max-w-2xl mx-auto px-4 pb-16">
      <VitalsBar plan={plan} />

      {plan.progress_note ? (
        <div className="rounded-xl p-4 mb-5 border flex gap-2 items-start" style={{ borderColor: C.gold, background: "#FBF6EC" }}>
          <TrendingUp size={16} style={{ color: C.gold, marginTop: 2, flexShrink: 0 }} />
          <p style={{ fontFamily: F_BODY, color: C.ink }} className="text-sm">{plan.progress_note}</p>
        </div>
      ) : null}

      {isAnnual && <PhaseRoadmap phases={plan.phases} />}

      <div className="mb-6">
        <h3 className="text-sm uppercase tracking-wide mb-2 flex items-center gap-1.5" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
          {isAnnual ? <CalendarDays size={14} /> : <Activity size={14} />} แผนรายสัปดาห์
        </h3>
        {isAnnual ? (
          <WeekCalendar week={plan.week} />
        ) : (
          <div className="rounded-2xl border overflow-hidden" style={{ borderColor: C.line, background: C.panel }}>
            {plan.week?.map((d, i) => (
              <div key={d.day + i} className="px-4 py-3 flex gap-3 items-start" style={{ borderBottom: i < plan.week.length - 1 ? `1px solid ${C.line}` : "none" }}>
                <span className="text-xs font-semibold rounded-md px-2 py-1 flex-shrink-0" style={{ background: C.bg, color: C.ink, fontFamily: F_MONO }}>
                  {d.day}
                </span>
                <div>
                  <div className="text-sm font-medium" style={{ color: C.ink, fontFamily: F_BODY }}>{d.focus}</div>
                  <div className="text-sm" style={{ color: C.inkFaint, fontFamily: F_BODY }}>{d.detail}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mb-6">
        <h3 className="text-sm uppercase tracking-wide mb-2 flex items-center gap-1.5" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
          <Flame size={14} /> {isAnnual ? "เมนูอาหาร (เลือกได้ 2 ตัวเลือก)" : "ตัวอย่างมื้ออาหาร"}
        </h3>
        <div className="grid grid-cols-2 gap-3">
          {plan.meals && Object.entries(plan.meals).map(([k, v]) => (
            <div key={k} className="rounded-xl border p-3" style={{ borderColor: C.line, background: C.panel }}>
              <div className="text-[11px] uppercase mb-1" style={{ color: C.pulseDeep, fontFamily: F_MONO }}>{k}</div>
              <div className="text-sm" style={{ color: C.ink, fontFamily: F_BODY }}>
                {Array.isArray(v) ? v.join(" หรือ ") : v}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="mb-6">
        <h3 className="text-sm uppercase tracking-wide mb-2" style={{ color: C.inkFaint, fontFamily: F_MONO }}>เคล็ดลับ</h3>
        <ul className="space-y-2">
          {plan.tips?.map((t, i) => (
            <li key={i} className="flex gap-2 text-sm items-start" style={{ color: C.ink, fontFamily: F_BODY }}>
              <Check size={16} style={{ color: C.pulse, marginTop: 2, flexShrink: 0 }} /> {t}
            </li>
          ))}
        </ul>
      </div>

      {plan.note ? <p className="text-xs mb-8" style={{ color: C.inkFaint, fontFamily: F_BODY }}>{plan.note}</p> : null}

      <div className="rounded-2xl border-2 border-dashed p-5 mb-6" style={{ borderColor: C.gold, background: "#FEFCF7" }}>
        <h3 className="text-base font-semibold mb-1 flex items-center gap-1.5" style={{ color: C.ink, fontFamily: F_DISPLAY }}>
          <Sparkles size={16} style={{ color: C.gold }} /> เช็คอินประจำสัปดาห์
        </h3>
        <p className="text-xs mb-4" style={{ color: C.inkFaint, fontFamily: F_BODY }}>
          อัปเดตน้ำหนักและความรู้สึก แล้ว AI จะปรับแผนสัปดาห์ถัดไปให้
        </p>
        <Field label="น้ำหนักล่าสุด (กก.)">
          <TextInput type="number" value={checkinFields.weight} onChange={(e) => setCheckinFields((s) => ({ ...s, weight: e.target.value }))} placeholder={profile.weight} />
        </Field>
        <Field label="รู้สึกยังไงกับแผนสัปดาห์นี้">
          <SelectInput options={FEELINGS} value={checkinFields.feeling} onChange={(e) => setCheckinFields((s) => ({ ...s, feeling: e.target.value }))} />
        </Field>
        <button
          onClick={onCheckin}
          disabled={checkinState === "loading" || !checkinFields.weight}
          className="w-full rounded-lg py-3 font-medium text-sm flex items-center justify-center gap-1.5 transition disabled:opacity-50"
          style={{ background: C.ink, color: "#F4F8F5", fontFamily: F_DISPLAY }}
        >
          {checkinState === "loading" ? "กำลังอัปเดตแผน..." : "อัปเดตแผนของฉัน"}
          {checkinState !== "loading" && <ChevronRight size={16} />}
        </button>
        {checkinState === "error" && (
          <p className="text-xs mt-2" style={{ color: C.pulseDeep, fontFamily: F_BODY }}>{checkinErrorMsg || "อัปเดตไม่สำเร็จ ลองใหม่อีกครั้งครับ"}</p>
        )}
      </div>

      {isAnnual && <WeightTrend history={history} />}

      {history.length > 0 && (
        <div className="mb-8">
          <h3 className="text-sm uppercase tracking-wide mb-2" style={{ color: C.inkFaint, fontFamily: F_MONO }}>ประวัติการเช็คอิน</h3>
          <div className="space-y-2">
            {[...history].reverse().map((h, i) => (
              <div key={i} className="flex justify-between text-sm rounded-lg px-3 py-2" style={{ background: C.panel, border: `1px solid ${C.line}` }}>
                <span style={{ color: C.inkFaint, fontFamily: F_MONO }}>{h.date}</span>
                <span style={{ color: C.ink, fontFamily: F_MONO }}>{h.weight} กก.</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <button onClick={onReset} className="flex items-center gap-1.5 text-xs mx-auto" style={{ color: C.inkFaint, fontFamily: F_BODY }}>
        <RotateCcw size={12} /> เริ่มโปรไฟล์ใหม่
      </button>
    </div>
  );
}

function PrivacyModal({ onClose }) {
  const sections = [
    {
      title: "ข้อมูลที่เก็บ",
      body: "อีเมลและรหัสผ่าน (รหัสผ่านเข้ารหัสไว้ ไม่มีใครเห็นรหัสจริงแม้แต่เจ้าของเว็บ), ข้อมูลสุขภาพที่คุณกรอกเอง (เพศ อายุ ส่วนสูง น้ำหนัก เป้าหมาย ระดับกิจกรรม ข้อจำกัดการกิน), ประวัติน้ำหนักที่เช็คอิน, แผนที่ AI สร้างให้ และประวัติการอ้างชำระเงิน (แพ็กเกจ จำนวนเงิน เวลา)",
    },
    {
      title: "ใช้ข้อมูลไปทำอะไร",
      body: "ใช้เพื่อสร้างและปรับแผนออกกำลังกาย-โภชนาการเฉพาะบุคคลเท่านั้น ไม่ใช้เพื่อวัตถุประสงค์อื่น และไม่ขายข้อมูลให้บุคคลที่สาม",
    },
    {
      title: "แชร์กับใครบ้าง",
      body: "ข้อมูลโปรไฟล์ (ไม่รวมอีเมล/รหัสผ่าน) จะถูกส่งไปประมวลผลที่ Anthropic (ผู้พัฒนา Claude AI) เพื่อสร้างแผนเท่านั้น ไม่มีการแชร์เพื่อการตลาดหรือขายต่อ",
    },
    {
      title: "ความปลอดภัย",
      body: "ข้อมูลเก็บบน Supabase พร้อม Row Level Security ที่จำกัดให้แต่ละบัญชีเห็น/แก้ไขได้เฉพาะข้อมูลของตัวเอง เจ้าของเว็บเห็นเฉพาะรายการชำระเงินเพื่อตรวจสอบเท่านั้น",
    },
    {
      title: "การชำระเงิน",
      body: "เว็บนี้ไม่เก็บเลขบัตร/เลขบัญชีธนาคารของคุณ การโอนเงินทำผ่านแอปธนาคารของคุณโดยตรง เว็บบันทึกเพียงแพ็กเกจ จำนวนเงิน และเวลาที่อ้างว่าชำระ เพื่อการตรวจสอบเท่านั้น",
    },
    {
      title: "สิทธิ์ของคุณ",
      body: `ขอดู แก้ไข หรือลบข้อมูล/บัญชีของคุณได้ทุกเมื่อ โดยติดต่อ ${CONTACT_EMAIL} — การลบบัญชีจะลบข้อมูลที่เกี่ยวข้องทั้งหมดออกจากระบบ`,
    },
  ];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(16,36,28,0.5)" }}>
      <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl border p-6" style={{ background: C.panel, borderColor: C.line }}>
        <h2 style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-lg font-semibold mb-4">นโยบายความเป็นส่วนตัว</h2>
        <div className="space-y-4 mb-5">
          {sections.map((s) => (
            <div key={s.title}>
              <h3 className="text-sm font-semibold mb-1" style={{ color: C.pulseDeep, fontFamily: F_DISPLAY }}>{s.title}</h3>
              <p className="text-sm leading-relaxed" style={{ color: C.inkSoft, fontFamily: F_BODY }}>{s.body}</p>
            </div>
          ))}
        </div>
        <p className="text-xs mb-5 p-3 rounded-lg" style={{ background: "#FBF6EC", color: C.gold, fontFamily: F_BODY }}>
          ข้อความนี้เป็นแค่ร่างเบื้องต้น ไม่ใช่คำแนะนำทางกฎหมาย เจ้าของเว็บควรปรึกษาผู้เชี่ยวชาญด้านกฎหมายเพื่อให้สอดคล้องกับ พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล (PDPA) ก่อนเปิดใช้งานจริง โดยเฉพาะเพราะมีการเก็บข้อมูลสุขภาพซึ่งเป็นข้อมูลอ่อนไหว
        </p>
        <button
          onClick={onClose}
          className="w-full rounded-lg py-2.5 text-sm font-medium"
          style={{ background: C.ink, color: "#F4F8F5", fontFamily: F_DISPLAY }}
        >
          ปิด
        </button>
      </div>
    </div>
  );
}

function SetupNotice() {
  return (
    <div className="min-h-screen flex items-center justify-center px-6" style={{ background: C.bg }}>
      <div className="max-w-md rounded-2xl border p-6 text-center" style={{ background: C.panel, borderColor: C.line }}>
        <AlertTriangle size={22} style={{ color: C.gold, margin: "0 auto 12px" }} />
        <h2 style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-lg font-semibold mb-2">
          ยังไม่ได้ตั้งค่า Supabase
        </h2>
        <p className="text-sm" style={{ color: C.inkSoft, fontFamily: F_BODY }}>
          เพิ่ม <code>VITE_SUPABASE_URL</code> และ <code>VITE_SUPABASE_ANON_KEY</code> ใน Environment Variables
          (ดูขั้นตอนใน README.md) แล้ว redeploy อีกครั้ง
        </p>
      </div>
    </div>
  );
}

function Login() {
  const [mode, setMode] = useState("signin"); // signin | signup | forgot
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPrivacy, setShowPrivacy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      if (mode === "signup") {
        const { error: err } = await supabase.auth.signUp({ email, password });
        if (err) throw err;
        setNotice("สมัครสำเร็จ — ถ้าโปรเจกต์เปิดยืนยันอีเมลไว้ ให้เช็คอีเมลก่อนเข้าสู่ระบบ");
        setMode("signin");
      } else if (mode === "forgot") {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin,
        });
        if (err) throw err;
        setNotice("ส่งลิงก์รีเซ็ตรหัสผ่านไปที่อีเมลแล้ว เช็คกล่องจดหมาย (รวมโฟลเดอร์ spam)");
        setMode("signin");
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
      }
    } catch (err) {
      setError(err.message === "Invalid login credentials" ? "อีเมลหรือรหัสผ่านไม่ถูกต้อง" : err.message);
    } finally {
      setLoading(false);
    }
  };

  const titles = {
    signin: "เข้าสู่ระบบเพื่อดูแผนของคุณ",
    signup: "สร้างบัญชีใหม่",
    forgot: "ตั้งรหัสผ่านใหม่ทางอีเมล",
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-6" style={{ background: C.bg }}>
      {showPrivacy && <PrivacyModal onClose={() => setShowPrivacy(false)} />}
      <div className="w-full max-w-sm rounded-2xl border p-6" style={{ background: C.panel, borderColor: C.line }}>
        <div className="text-center mb-6">
          <span style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-xl font-semibold tracking-tight">
            VITAL<span style={{ color: C.pulse }}>.</span>
          </span>
          <p className="text-xs mt-1" style={{ color: C.inkFaint, fontFamily: F_BODY }}>{titles[mode]}</p>
        </div>

        <form onSubmit={submit}>
          <Field label="อีเมล">
            <div className="relative">
              <Mail size={15} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: C.inkFaint }} />
              <input
                type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                className="w-full pl-8 pr-3 py-2.5 rounded-lg border text-[15px] outline-none focus:ring-2 transition"
                style={{ ...inputStyle, "--tw-ring-color": C.pulse }}
                placeholder="you@email.com"
              />
            </div>
          </Field>

          {mode !== "forgot" && (
            <Field label="รหัสผ่าน">
              <div className="relative">
                <KeyRound size={15} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: C.inkFaint }} />
                <input
                  type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-8 pr-3 py-2.5 rounded-lg border text-[15px] outline-none focus:ring-2 transition"
                  style={{ ...inputStyle, "--tw-ring-color": C.pulse }}
                  placeholder="อย่างน้อย 6 ตัวอักษร"
                />
              </div>
            </Field>
          )}

          {mode === "signin" && (
            <button
              type="button"
              onClick={() => { setMode("forgot"); setError(""); setNotice(""); }}
              className="text-xs mb-4 -mt-2 block"
              style={{ color: C.inkFaint, fontFamily: F_BODY }}
            >
              ลืมรหัสผ่าน?
            </button>
          )}

          {error && <p className="text-xs mb-3" style={{ color: C.pulseDeep, fontFamily: F_BODY }}>{error}</p>}
          {notice && <p className="text-xs mb-3" style={{ color: C.gold, fontFamily: F_BODY }}>{notice}</p>}

          <button
            type="submit" disabled={loading}
            className="w-full rounded-lg py-3 font-medium text-sm transition disabled:opacity-60"
            style={{ background: C.pulse, color: "#fff", fontFamily: F_DISPLAY }}
          >
            {loading ? "กำลังดำเนินการ..." : mode === "signin" ? "เข้าสู่ระบบ" : mode === "signup" ? "สมัครสมาชิก" : "ส่งลิงก์รีเซ็ตรหัสผ่าน"}
          </button>
        </form>

        {mode === "forgot" ? (
          <button
            onClick={() => { setMode("signin"); setError(""); setNotice(""); }}
            className="w-full text-center text-xs mt-4"
            style={{ color: C.inkFaint, fontFamily: F_BODY }}
          >
            ← กลับไปเข้าสู่ระบบ
          </button>
        ) : (
          <button
            onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setNotice(""); }}
            className="w-full text-center text-xs mt-4"
            style={{ color: C.inkFaint, fontFamily: F_BODY }}
          >
            {mode === "signin" ? "ยังไม่มีบัญชี? สมัครสมาชิก" : "มีบัญชีอยู่แล้ว? เข้าสู่ระบบ"}
          </button>
        )}

        <button
          onClick={() => setShowPrivacy(true)}
          className="w-full text-center text-[11px] mt-4"
          style={{ color: C.inkFaint, fontFamily: F_BODY, textDecoration: "underline" }}
        >
          นโยบายความเป็นส่วนตัว
        </button>
      </div>
    </div>
  );
}

function statusLabel(s) {
  if (s === "verified") return { text: "ยืนยันแล้ว", color: "#2E7D4F" };
  if (s === "rejected") return { text: "ปฏิเสธ", color: C.pulseDeep };
  return { text: "รอตรวจสอบ", color: C.gold };
}

function AdminPanel({ user, onClose }) {
  const [claims, setClaims] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from("payment_claims")
      .select("*, profiles(display_name)")
      .order("claimed_at", { ascending: false })
      .limit(100);
    setClaims(data || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const verify = async (claim) => {
    setBusyId(claim.id);
    await supabase
      .from("payment_claims")
      .update({ status: "verified", reviewed_at: new Date().toISOString(), reviewed_by: user.id })
      .eq("id", claim.id);
    await load();
    setBusyId(null);
  };

  const reject = async (claim) => {
    setBusyId(claim.id);
    await supabase
      .from("payment_claims")
      .update({ status: "rejected", reviewed_at: new Date().toISOString(), reviewed_by: user.id })
      .eq("id", claim.id);
    // ตัดสิทธิ์ทันที — เรียกผ่านฟังก์ชันเฉพาะทาง (ไม่ใช่ update ตรงๆ) เพราะแอดมินแก้ไขแถวคนอื่นโดยตรงไม่ได้
    // นี่คือส่วนที่ทำให้ระบบมีความปลอดภัยจริง ไม่ใช่แค่บันทึกไว้เฉยๆ
    await supabase.rpc("admin_revoke_tier", { target_user_id: claim.user_id });
    await load();
    setBusyId(null);
  };

  return (
    <div className="max-w-2xl mx-auto px-4 pb-16 pt-6">
      <div className="flex items-center justify-between mb-5">
        <h2 style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-xl font-semibold flex items-center gap-2">
          <ShieldCheck size={20} style={{ color: C.gold }} /> แผงควบคุมแอดมิน
        </h2>
        <button onClick={onClose} className="text-xs" style={{ color: C.inkFaint, fontFamily: F_BODY }}>← กลับ</button>
      </div>
      <p className="text-xs mb-5" style={{ color: C.inkFaint, fontFamily: F_BODY }}>
        ตรวจรายการที่มีคนกด “ฉันชำระเงินแล้ว” เทียบกับแอปธนาคารของคุณ กด “ยืนยัน” ถ้าเงินเข้าจริง หรือ “ปฏิเสธ” เพื่อตัดสิทธิ์ทันทีถ้าไม่พบรายการโอน
      </p>

      {loading ? (
        <p className="text-sm text-center py-10" style={{ color: C.inkFaint, fontFamily: F_BODY }}>กำลังโหลด...</p>
      ) : claims.length === 0 ? (
        <p className="text-sm text-center py-10" style={{ color: C.inkFaint, fontFamily: F_BODY }}>ยังไม่มีรายการชำระเงิน</p>
      ) : (
        <div className="space-y-2">
          {claims.map((c) => {
            const st = statusLabel(c.status);
            return (
              <div key={c.id} className="rounded-xl border p-3 flex items-center justify-between gap-3" style={{ borderColor: C.line, background: C.panel }}>
                <div>
                  <div className="text-sm font-medium" style={{ color: C.ink, fontFamily: F_BODY }}>
                    {c.profiles?.display_name || "ไม่ระบุชื่อ"} · {TIERS[c.tier]?.label || c.tier}
                  </div>
                  <div className="text-xs" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
                    {c.amount} บาท · {new Date(c.claimed_at).toLocaleString("th-TH")}
                  </div>
                  <div className="text-xs font-medium mt-0.5" style={{ color: st.color, fontFamily: F_MONO }}>{st.text}</div>
                </div>
                {c.status === "pending" && (
                  <div className="flex gap-1.5 flex-shrink-0">
                    <button
                      onClick={() => verify(c)} disabled={busyId === c.id}
                      className="text-xs px-2.5 py-1.5 rounded-lg font-medium disabled:opacity-50"
                      style={{ background: C.ink, color: "#F4F8F5", fontFamily: F_DISPLAY }}
                    >
                      ยืนยัน
                    </button>
                    <button
                      onClick={() => reject(c)} disabled={busyId === c.id}
                      className="text-xs px-2.5 py-1.5 rounded-lg font-medium disabled:opacity-50"
                      style={{ background: "#FBEAE6", color: C.pulseDeep, fontFamily: F_DISPLAY }}
                    >
                      ปฏิเสธ
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MainApp({ user, onSignOut }) {
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [view, setView] = useState("landing"); // landing | picker | payment | loading | plan
  const [profile, setProfile] = useState({
    name: "", gender: "หญิง", age: "", height: "", weight: "",
    goal: GOALS[0], activity: ACTIVITIES[1], experience: EXPERIENCE[0], restriction: "",
  });
  const [plan, setPlan] = useState(null);
  const [activeTier, setActiveTier] = useState(null);
  const [unlockedTier, setUnlockedTier] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [history, setHistory] = useState([]);
  const [errorMsg, setErrorMsg] = useState("");
  const [checkinState, setCheckinState] = useState("idle");
  const [checkinErrorMsg, setCheckinErrorMsg] = useState("");
  const [checkinFields, setCheckinFields] = useState({ weight: "", feeling: FEELINGS[0] });
  const [pendingTier, setPendingTier] = useState(null);

  const estimate = calcEstimate(profile);

  useEffect(() => {
    (async () => {
      const { data: row } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
      if (row) {
        setProfile({
          name: row.display_name || "",
          gender: row.gender || "หญิง",
          age: row.age ?? "",
          height: row.height ?? "",
          weight: row.weight ?? "",
          goal: row.goal || GOALS[0],
          activity: row.activity || ACTIVITIES[1],
          experience: row.experience || EXPERIENCE[0],
          restriction: row.restriction || "",
        });
        setActiveTier(row.tier || null);
        setUnlockedTier(row.unlocked_tier || null);
        setPlan(row.plan || null);
        setHistory(row.history || []);
        setIsAdmin(!!row.is_admin);
        if (row.tier && row.plan) setView("plan");
      }
      setLoadingProfile(false);
    })();
  }, [user.id]);

  const persist = useCallback(async (nextProfile, nextPlan, nextTier, nextHistory) => {
    await supabase.from("profiles").update({
      display_name: nextProfile.name,
      gender: nextProfile.gender,
      age: nextProfile.age ? Number(nextProfile.age) : null,
      height: nextProfile.height ? Number(nextProfile.height) : null,
      weight: nextProfile.weight ? Number(nextProfile.weight) : null,
      goal: nextProfile.goal,
      activity: nextProfile.activity,
      experience: nextProfile.experience,
      restriction: nextProfile.restriction,
      tier: nextTier,
      plan: nextPlan,
      history: nextHistory,
      updated_at: new Date().toISOString(),
    }).eq("id", user.id);
  }, [user.id]);

  const isValid = profile.age && profile.height && profile.weight;

  const runGeneration = async (tier) => {
    setView("loading");
    setErrorMsg("");
    try {
      const sys = buildSystemPrompt(tier, estimate);
      const userMsg = `ข้อมูลผู้ใช้: ชื่อเล่น ${profile.name || "ไม่ระบุ"}, เพศ ${profile.gender}, อายุ ${profile.age} ปี, ส่วนสูง ${profile.height} ซม., น้ำหนัก ${profile.weight} กก., เป้าหมาย ${profile.goal}, ระดับกิจกรรม ${profile.activity}, ระดับประสบการณ์ ${profile.experience}, ข้อจำกัดการกิน/แพ้อาหาร: ${profile.restriction || "ไม่มี"}. กรุณาสร้างแผนตาม schema ที่กำหนด (เป็นการสร้างครั้งแรก)`;
      const result = await callVitalAPI(sys, userMsg);
      setPlan(result);
      setActiveTier(tier);
      setHistory([]);
      setView("plan");
      persist(profile, result, tier, []);
    } catch (e) {
      const messages = {
        truncated: "แผนซับซ้อนเกินไปสำหรับตอนนี้ ลองกดสร้างแผนอีกครั้งครับ (ระบบพยายามย่อให้แล้วแต่ยังไม่พอ)",
        rate_limited: "วันนี้สร้าง/ปรับแผนครบโควตาแล้ว ลองใหม่อีกครั้งพรุ่งนี้ครับ",
        no_session: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
      };
      setErrorMsg(messages[e.message] || "สร้างแผนไม่สำเร็จ ลองใหม่อีกครั้งครับ");
      setView(unlockedTier ? "landing" : "picker");
    }
  };

  const handleGenerateClick = () => {
    if (unlockedTier) {
      runGeneration(unlockedTier);
    } else {
      setView("picker");
    }
  };

  const handleTierSelect = (tierKey) => {
    if (tierKey === "free") {
      runGeneration("free");
    } else {
      setPendingTier(tierKey);
      setView("payment");
    }
  };

  const handlePaid = async () => {
    // บันทึกทุกครั้งที่มีการอ้างว่าจ่ายเงิน — ผูกกับบัญชีจริง ตรวจสอบย้อนหลังได้ และแอดมินเพิกถอนได้ถ้าไม่จริง
    await supabase.from("payment_claims").insert({
      user_id: user.id,
      tier: pendingTier,
      amount: TIERS[pendingTier].price,
    });
    await supabase.from("profiles").update({ unlocked_tier: pendingTier }).eq("id", user.id);
    setUnlockedTier(pendingTier);
    runGeneration(pendingTier);
  };

  const handleCheckin = async () => {
    setCheckinState("loading");
    setCheckinErrorMsg("");
    try {
      const sys = buildSystemPrompt(activeTier, estimate);
      const userMsg = `นี่คือแผนก่อนหน้า: เป้าหมาย ${profile.goal}, แคลอรี่เดิม ${plan.calories} kcal, น้ำหนักตอนเริ่ม ${profile.weight} กก. ตอนนี้เช็คอินสัปดาห์ใหม่: น้ำหนักล่าสุด ${checkinFields.weight} กก., ความรู้สึกระหว่างทำตามแผน: "${checkinFields.feeling}". กรุณาปรับแผนสัปดาห์ถัดไปตาม schema เดิม พร้อมเขียน progress_note เปรียบเทียบกับก่อนหน้าสั้นๆ 1-2 ประโยค`;
      const result = await callVitalAPI(sys, userMsg);
      const nextProfile = { ...profile, weight: checkinFields.weight };
      const nextHistory = [...history, { date: new Date().toLocaleDateString("th-TH"), weight: checkinFields.weight }];
      setPlan(result);
      setProfile(nextProfile);
      setHistory(nextHistory);
      setCheckinFields({ weight: "", feeling: FEELINGS[0] });
      setCheckinState("idle");
      persist(nextProfile, result, activeTier, nextHistory);
    } catch (e) {
      const messages = {
        truncated: "แผนซับซ้อนเกินไปสำหรับตอนนี้ ลองอีกครั้งครับ",
        rate_limited: "วันนี้ครบโควตาการปรับแผนแล้ว ลองใหม่พรุ่งนี้ครับ",
        no_session: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
      };
      setCheckinErrorMsg(messages[e.message] || "อัปเดตไม่สำเร็จ ลองใหม่อีกครั้งครับ");
      setCheckinState("error");
    }
  };

  const handleReset = async () => {
    await supabase.from("profiles").update({
      display_name: null, gender: "หญิง", age: null, height: null, weight: null,
      goal: null, activity: null, experience: null, restriction: null,
      tier: null, unlocked_tier: null, plan: null, history: [],
    }).eq("id", user.id);
    setUnlockedTier(null);
    setProfile({ name: "", gender: "หญิง", age: "", height: "", weight: "", goal: GOALS[0], activity: ACTIVITIES[1], experience: EXPERIENCE[0], restriction: "" });
    setPlan(null);
    setActiveTier(null);
    setHistory([]);
    setView("landing");
  };

  if (loadingProfile) {
    return <div style={{ background: C.bg, minHeight: "100vh" }} />;
  }

  if (showAdmin) {
    return (
      <div style={{ background: C.bg, minHeight: "100vh", fontFamily: F_BODY }}>
        <header className="px-5 py-4 flex items-center justify-between max-w-5xl mx-auto">
          <span style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-lg font-semibold tracking-tight">
            {BRAND_NAME.replace(/\.$/, "")}<span style={{ color: C.pulse }}>.</span>
          </span>
        </header>
        <AdminPanel user={user} onClose={() => setShowAdmin(false)} />
      </div>
    );
  }

  return (
    <div style={{ background: C.bg, minHeight: "100vh", fontFamily: F_BODY }}>
      {showPrivacy && <PrivacyModal onClose={() => setShowPrivacy(false)} />}
      <header className="px-5 py-4 flex items-center justify-between max-w-5xl mx-auto">
        <span style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-lg font-semibold tracking-tight">
          {BRAND_NAME.replace(/\.$/, "")}<span style={{ color: C.pulse }}>.</span>
        </span>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button
              onClick={() => setShowAdmin(true)}
              className="text-[11px] px-2 py-1 rounded-full flex items-center gap-1"
              style={{ background: "#EAF1EC", color: C.ink, fontFamily: F_MONO }}
            >
              <ShieldAlert size={12} /> ADMIN
            </button>
          )}
          <button
            onClick={() => setShowPrivacy(true)}
            className="text-[11px] px-2 py-1 rounded-full"
            style={{ background: "#F1F3F0", color: C.inkFaint, fontFamily: F_MONO }}
          >
            ความเป็นส่วนตัว
          </button>
          <button
            onClick={onSignOut}
            className="text-[11px] px-2 py-1 rounded-full flex items-center gap-1"
            style={{ background: "#FBF6EC", color: C.gold, fontFamily: F_MONO }}
          >
            <LogOut size={12} /> ออกจากระบบ
          </button>
        </div>
      </header>

      {view === "loading" && <Scanner />}

      {view === "picker" && <TierPicker onSelect={handleTierSelect} />}

      {view === "payment" && pendingTier && (
        <Payment tierKey={pendingTier} onPaid={handlePaid} onBack={() => setView("picker")} />
      )}

      {view === "landing" && (
        <div className="max-w-5xl mx-auto px-5 pt-6 pb-16 grid md:grid-cols-2 gap-10 items-start">
          <div className="pt-2">
            <h1 style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-3xl md:text-4xl font-semibold leading-tight mb-4">
              ระบบ AI ที่ออกแบบแผนเปลี่ยนร่างกาย เฉพาะคุณ
            </h1>
            <p style={{ color: C.inkSoft }} className="text-[15px] leading-relaxed mb-6">
              กรอกข้อมูลของคุณ แล้วให้ AI คำนวณแคลอรี่ มาโคร และตารางฝึกที่เหมาะกับตัวคุณจริงๆ
              เลือกได้ตั้งแต่แพ็กเกจฟรีไปจนถึงแพ็กเกจรายปีที่ปรับแผนให้ทุกสัปดาห์
            </p>
            <div className="flex gap-4 text-sm" style={{ color: C.inkFaint, fontFamily: F_MONO }}>
              <span>01 — ข้อมูล</span>
              <span>02 — เลือกแพ็กเกจ</span>
              <span>03 — แผนของคุณ</span>
            </div>
          </div>

          <div>
            <div className="rounded-2xl border p-5 mb-4" style={{ background: C.panel, borderColor: C.line }}>
              <div className="grid grid-cols-2 gap-3">
                <Field label="ชื่อเล่น (ไม่บังคับ)">
                  <TextInput value={profile.name} onChange={(e) => setProfile((s) => ({ ...s, name: e.target.value }))} placeholder="เช่น มิว" />
                </Field>
                <Field label="เพศ">
                  <SelectInput options={["หญิง", "ชาย", "อื่นๆ"]} value={profile.gender} onChange={(e) => setProfile((s) => ({ ...s, gender: e.target.value }))} />
                </Field>
                <Field label="อายุ">
                  <TextInput type="number" value={profile.age} onChange={(e) => setProfile((s) => ({ ...s, age: e.target.value }))} placeholder="25" />
                </Field>
                <Field label="ส่วนสูง (ซม.)">
                  <TextInput type="number" value={profile.height} onChange={(e) => setProfile((s) => ({ ...s, height: e.target.value }))} placeholder="165" />
                </Field>
                <Field label="น้ำหนัก (กก.)">
                  <TextInput type="number" value={profile.weight} onChange={(e) => setProfile((s) => ({ ...s, weight: e.target.value }))} placeholder="60" />
                </Field>
                <Field label="ระดับกิจกรรม">
                  <SelectInput options={ACTIVITIES} value={profile.activity} onChange={(e) => setProfile((s) => ({ ...s, activity: e.target.value }))} />
                </Field>
                <Field label="เป้าหมาย">
                  <SelectInput options={GOALS} value={profile.goal} onChange={(e) => setProfile((s) => ({ ...s, goal: e.target.value }))} />
                </Field>
                <Field label="ประสบการณ์">
                  <SelectInput options={EXPERIENCE} value={profile.experience} onChange={(e) => setProfile((s) => ({ ...s, experience: e.target.value }))} />
                </Field>
              </div>
              <Field label="ข้อจำกัดการกิน / แพ้อาหาร (ไม่บังคับ)">
                <TextInput value={profile.restriction} onChange={(e) => setProfile((s) => ({ ...s, restriction: e.target.value }))} placeholder="เช่น มังสวิรัติ, แพ้นม" />
              </Field>

              <button
                onClick={handleGenerateClick}
                disabled={!isValid}
                className="w-full rounded-lg py-3.5 font-medium text-sm flex items-center justify-center gap-1.5 mt-2 transition disabled:opacity-40"
                style={{ background: C.pulse, color: "#fff", fontFamily: F_DISPLAY }}
              >
                สร้างแผนของฉัน <ChevronRight size={16} />
              </button>
              {errorMsg && <p className="text-xs mt-2 text-center" style={{ color: C.pulseDeep }}>{errorMsg}</p>}
            </div>

            <LiveSlip estimate={estimate} />
          </div>
        </div>
      )}

      {view === "plan" && plan && activeTier === "free" && (
        <FreePlanView plan={plan} onUpgrade={() => setView("picker")} />
      )}

      {view === "plan" && plan && activeTier && activeTier !== "free" && (
        <PaidPlanView
          tier={activeTier}
          plan={plan}
          profile={profile}
          history={history}
          onCheckin={handleCheckin}
          checkinState={checkinState}
          checkinErrorMsg={checkinErrorMsg}
          checkinFields={checkinFields}
          setCheckinFields={setCheckinFields}
          onReset={handleReset}
        />
      )}
    </div>
  );
}

function SetNewPassword({ onDone }) {
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const { error: err } = await supabase.auth.updateUser({ password });
      if (err) throw err;
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-6" style={{ background: C.bg }}>
      <div className="w-full max-w-sm rounded-2xl border p-6" style={{ background: C.panel, borderColor: C.line }}>
        <div className="text-center mb-6">
          <span style={{ fontFamily: F_DISPLAY, color: C.ink }} className="text-xl font-semibold tracking-tight">
            VITAL<span style={{ color: C.pulse }}>.</span>
          </span>
          <p className="text-xs mt-1" style={{ color: C.inkFaint, fontFamily: F_BODY }}>ตั้งรหัสผ่านใหม่</p>
        </div>

        {done ? (
          <>
            <p className="text-sm mb-4 text-center" style={{ color: C.inkSoft, fontFamily: F_BODY }}>
              เปลี่ยนรหัสผ่านสำเร็จแล้ว
            </p>
            <button
              onClick={onDone}
              className="w-full rounded-lg py-3 font-medium text-sm"
              style={{ background: C.pulse, color: "#fff", fontFamily: F_DISPLAY }}
            >
              เข้าใช้งานต่อ
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <Field label="รหัสผ่านใหม่">
              <div className="relative">
                <KeyRound size={15} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: C.inkFaint }} />
                <input
                  type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-8 pr-3 py-2.5 rounded-lg border text-[15px] outline-none focus:ring-2 transition"
                  style={{ ...inputStyle, "--tw-ring-color": C.pulse }}
                  placeholder="อย่างน้อย 6 ตัวอักษร"
                />
              </div>
            </Field>
            {error && <p className="text-xs mb-3" style={{ color: C.pulseDeep, fontFamily: F_BODY }}>{error}</p>}
            <button
              type="submit" disabled={loading}
              className="w-full rounded-lg py-3 font-medium text-sm transition disabled:opacity-60"
              style={{ background: C.pulse, color: "#fff", fontFamily: F_DISPLAY }}
            >
              {loading ? "กำลังบันทึก..." : "บันทึกรหัสผ่านใหม่"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function AuthGate() {
  useGoogleFonts();
  const [session, setSession] = useState(undefined); // undefined = loading, null = signed out
  const [recoveryMode, setRecoveryMode] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === "PASSWORD_RECOVERY") setRecoveryMode(true);
      setSession(newSession);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  if (!supabaseConfigured) return <SetupNotice />;
  if (session === undefined) return <div style={{ background: C.bg, minHeight: "100vh" }} />;
  if (recoveryMode) return <SetNewPassword onDone={() => setRecoveryMode(false)} />;
  if (!session) return <Login />;
  return <MainApp user={session.user} onSignOut={() => supabase.auth.signOut()} />;
}
