-- 0010: "This is me" flag on family profiles.
-- At most one self profile per owner; RLS is unchanged (owner only).

alter table profiles add column if not exists is_self boolean not null default false;

create unique index if not exists profiles_one_self_per_owner
  on profiles (owner_id)
  where is_self;
