-- ===================================================================
-- VITAL. — Supabase schema
-- วิธีใช้: เปิดโปรเจกต์ Supabase → SQL Editor → New query → วางไฟล์นี้ทั้งหมด → Run
-- ทำครั้งเดียวตอนตั้งค่าโปรเจกต์ใหม่
-- ===================================================================

-- 1) ตาราง profiles — ข้อมูลสมาชิกแต่ละคน (1 แถวต่อ 1 บัญชี)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  gender text,
  age int,
  height numeric,
  weight numeric,
  goal text,
  activity text,
  experience text,
  restriction text,
  tier text,                          -- 'free' | 'monthly' | 'annual' | null (ของแผนที่กำลังแสดงอยู่)
  unlocked_tier text,                 -- 'monthly' | 'annual' | null (แพ็กเกจที่จ่ายเงินปลดล็อกไว้ถาวร)
  plan jsonb,                         -- แผนล่าสุดจาก AI
  history jsonb not null default '[]'::jsonb,  -- ประวัติเช็คอิน
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2) ตาราง payment_claims — บันทึกทุกครั้งที่มีคนกด "ฉันชำระเงินแล้ว"
--    นี่คือส่วนที่ทำให้ตรวจสอบย้อนหลังได้ ต่างจากเดิมที่ไม่มีการบันทึกอะไรเลย
create table public.payment_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tier text not null,
  amount numeric not null,
  status text not null default 'pending',   -- 'pending' | 'verified' | 'rejected'
  claimed_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id)
);

create index payment_claims_user_id_idx on public.payment_claims(user_id);
create index payment_claims_status_idx on public.payment_claims(status);

-- 2.5) ตาราง generation_log — นับจำนวนครั้งที่แต่ละคนกดสร้าง/ปรับแผน ใช้จำกัด quota ต่อวัน
--      ตารางนี้เข้าถึงได้เฉพาะฝั่งเซิร์ฟเวอร์ (service_role) เท่านั้น ไม่เปิดให้ authenticated เข้าถึงเลย
--      เพื่อไม่ให้ผู้ใช้เห็นหรือแก้ไขค่าโควตาของตัวเองได้
create table public.generation_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index generation_log_user_created_idx on public.generation_log(user_id, created_at);
alter table public.generation_log enable row level security;
-- ไม่มี policy ให้ authenticated เลยโดยตั้งใจ — service_role bypass RLS อยู่แล้วจึงใช้งานได้ปกติจากฝั่ง API

-- 3) ฟังก์ชันเช็คว่าเป็นแอดมินไหม (security definer เพื่อไม่ให้ policy อ้างอิงตัวเองวนลูป)
create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public
as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- 4) เปิด Row Level Security — ถ้าไม่เปิดตรงนี้ ใครก็ตามที่มี anon key จะอ่าน/แก้ข้อมูลทุกคนได้หมด
alter table public.profiles enable row level security;
alter table public.payment_claims enable row level security;

-- 4.5) สิทธิ์ระดับตาราง (Supabase มักตั้งให้อัตโนมัติอยู่แล้ว แต่ระบุตรงนี้ชัดเจนไว้กันพลาด)
grant select, insert on public.profiles to authenticated;
grant select, insert, update on public.payment_claims to authenticated;

-- 5) นโยบายของ profiles: เจ้าของบัญชีเห็น/แก้ไขได้เฉพาะแถวตัวเอง แอดมินเห็นได้ทุกแถว
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  using (auth.uid() = id or public.is_admin());

create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- 6) นโยบายของ payment_claims: ผู้ใช้ยื่นได้เฉพาะของตัวเอง เห็นได้เฉพาะของตัวเอง แอดมินเห็น/แก้ไขได้ทุกแถว
create policy "claims_insert_own"
  on public.payment_claims for insert
  with check (auth.uid() = user_id);

create policy "claims_select_own_or_admin"
  on public.payment_claims for select
  using (auth.uid() = user_id or public.is_admin());

create policy "claims_update_admin_only"
  on public.payment_claims for update
  using (public.is_admin())
  with check (public.is_admin());

-- 6.5) จำกัดว่าสมาชิกทั่วไปแก้ไขได้เฉพาะคอลัมน์ข้อมูลส่วนตัวของตัวเอง
--      ห้ามแตะ is_admin เด็ดขาด แม้จะเป็นแถวของตัวเองก็ตาม (กันการเลื่อนสิทธิ์ตัวเองเป็นแอดมิน)
revoke update on public.profiles from authenticated;
grant update (
  display_name, gender, age, height, weight, goal, activity, experience,
  restriction, tier, unlocked_tier, plan, history, updated_at
) on public.profiles to authenticated;

-- 6.6) ฟังก์ชันสำหรับแอดมินใช้ "เพิกถอนสิทธิ์" ผู้ใช้คนอื่นโดยเฉพาะ (ตัดสิทธิ์เท่านั้น ทำอย่างอื่นไม่ได้)
--      ใช้แทนการ UPDATE ตรงๆ เพราะนโยบายด้านบนอนุญาตให้แก้ไขได้เฉพาะแถวของตัวเอง แม้เป็นแอดมินก็ตาม
create or replace function public.admin_revoke_tier(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not authorized';
  end if;
  update public.profiles set tier = null, unlocked_tier = null where id = target_user_id;
end;
$$;

grant execute on function public.admin_revoke_tier(uuid) to authenticated;

-- 7) สร้างแถว profiles อัตโนมัติทุกครั้งที่มีคนสมัครสมาชิกใหม่
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ===================================================================
-- เสร็จแล้ว! ขั้นถัดไป: หลังสมัครบัญชีแรกของคุณเองในเว็บ (สมัครเป็นสมาชิกปกติ)
-- กลับมาที่ Table Editor → เปิดตาราง profiles → หาแถวของคุณ → แก้ is_admin เป็น true
-- ถึงจะเห็นเมนู "แผงควบคุมแอดมิน" ในเว็บ
-- ===================================================================
