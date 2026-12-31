-- AIVAULT AI Translator backend
-- Reversible: see the rollback block at the end of this file.
-- No provider credentials or paid-provider configuration are added here.

create table if not exists public.translation_language_catalog (
  code text primary key,
  name text not null,
  storage_path text,
  package_size_bytes bigint,
  package_sha256 text,
  package_version text,
  runtime_compatible boolean not null default false,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint translation_language_code_format check (code ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  constraint translation_package_size_nonnegative check (package_size_bytes is null or package_size_bytes >= 0)
);

create table if not exists public.translation_language_downloads (
  user_id uuid not null references auth.users(id) on delete cascade,
  language_code text not null references public.translation_language_catalog(code) on delete cascade,
  package_version text not null,
  downloaded_at timestamptz not null default now(),
  primary key (user_id, language_code)
);

create table if not exists public.translation_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_text text not null,
  translated_text text not null,
  source_language text not null,
  target_language text not null,
  requested_model text,
  actual_provider text,
  actual_model text,
  fallback_used boolean not null default false,
  created_at timestamptz not null default now(),
  constraint translation_history_text_length check (
    char_length(source_text) between 1 and 20000 and
    char_length(translated_text) <= 40000
  )
);

create index if not exists translation_history_user_created_idx
  on public.translation_history(user_id, created_at desc);

alter table public.translation_language_catalog enable row level security;
alter table public.translation_language_downloads enable row level security;
alter table public.translation_history enable row level security;

drop policy if exists "Authenticated users can read enabled translation languages" on public.translation_language_catalog;
create policy "Authenticated users can read enabled translation languages"
  on public.translation_language_catalog for select to authenticated
  using (enabled = true);

drop policy if exists "Users read their own translation downloads" on public.translation_language_downloads;
create policy "Users read their own translation downloads"
  on public.translation_language_downloads for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users read their own translation history" on public.translation_history;
create policy "Users read their own translation history"
  on public.translation_history for select to authenticated
  using ((select auth.uid()) = user_id);

-- Edge Function writes are performed server-side after validating the Supabase access token.
-- No client INSERT/UPDATE/DELETE policies are granted.

grant select on public.translation_language_catalog to authenticated;
grant select on public.translation_language_downloads to authenticated;
grant select on public.translation_history to authenticated;
grant all on public.translation_language_catalog to service_role;
grant all on public.translation_language_downloads to service_role;
grant all on public.translation_history to service_role;

insert into public.translation_language_catalog (code, name) values
 ('zh-TW','繁體中文（台灣）'),('zh-CN','簡體中文'),('en','英語'),('en-GB','英語（英國）'),
 ('en-US','英語（美國）'),('en-CA','英語（加拿大）'),('en-AU','英語（澳洲）'),('ja','日語'),('ko','韓語'),('fr','法語'),('de','德語'),
 ('es','西班牙語'),('it','義大利語'),('pt','葡萄牙語'),('ru','俄語'),('ar','阿拉伯語'),
 ('tr','土耳其語'),('th','泰語'),('vi','越南語'),('id','印尼語'),('ms','馬來語'),
 ('nl','荷蘭語'),('sv','瑞典語'),('no','挪威語'),('fi','芬蘭語'),('el','希臘語'),
 ('cs','捷克語'),('hu','匈牙利語'),('ro','羅馬尼亞語'),('bg','保加利亞語'),('pl','波蘭語'),
 ('da','丹麥語'),('uk','烏克蘭語'),('hr','克羅埃西亞語'),('sr','塞爾維亞語'),
 ('sk','斯洛伐克語'),('sl','斯洛維尼亞語'),('et','愛沙尼亞語'),('lv','拉脫維亞語'),
 ('lt','立陶宛語'),('he','希伯來語'),('hi','印地語'),('bn','孟加拉語'),
 ('ta','泰米爾語'),('te','泰盧固語'),('mr','馬拉地語'),('ur','烏爾都語'),
 ('fa','波斯語'),('sw','斯瓦希里語'),('eo','世界語'),('gl','加利西亞語'),
 ('ca','加泰隆尼亞語'),('kn','卡納達語'),('gu','古吉拉特語'),('ne','尼泊爾語'),
 ('fy','弗里西亞語'),('be','白俄羅斯語'),('tk','土庫曼語'),('bs','波士尼亞語'),
 ('sq','阿爾巴尼亞語'),('mk','馬其頓語'),('mn','蒙古語'),('bo','藏語'),
 ('ug','維吾爾語'),('kk','哈薩克語'),('ky','吉爾吉斯語'),('tg','塔吉克語'),
 ('uz','烏茲別克語'),('hy','亞美尼亞語'),('ka','喬治亞語'),('az','亞塞拜然語'),
 ('ku','庫德語'),('ps','普什圖語'),('sd','信德語'),('pa','旁遮普語'),
 ('or','奧里亞語'),('ml','馬拉雅拉姆語'),('si','僧伽羅語'),('my','緬甸語'),
 ('km','高棉語'),('lo','寮語'),('fil','菲律賓語'),('yi','意第緒語'),
 ('la','拉丁語'),('cy','威爾斯語'),('ga','愛爾蘭語'),('gd','蘇格蘭蓋爾語'),
 ('mt','馬爾他語'),('is','冰島語'),('lb','盧森堡語'),('af','南非荷蘭語'),
 ('zu','祖魯語'),('xh','科薩語'),('so','索馬利亞語'),('am','阿姆哈拉語'),
 ('ha','豪薩語'),('yo','約魯巴語'),('ig','伊博語'),('mg','馬達加斯加語'),
 ('mi','毛利語'),('sm','薩摩亞語'),('haw','夏威夷語')
on conflict (code) do update set name = excluded.name, updated_at = now();

-- Private bucket. Objects are published by uploading real, versioned language-pack artifacts.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('translator-language-packs', 'translator-language-packs', false, 524288000,
        array['application/zip','application/octet-stream','application/gzip'])
on conflict (id) do update set public = false;

-- ROLLBACK (run manually only if this feature is being removed):
-- drop table if exists public.translation_history;
-- drop table if exists public.translation_language_downloads;
-- drop table if exists public.translation_language_catalog;
-- delete from storage.buckets where id = 'translator-language-packs';
