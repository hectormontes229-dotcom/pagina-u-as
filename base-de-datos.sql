create table public.clientas (
  id bigint generated always as identity primary key,
  nombre text not null,
  apellido text not null,
  telefono text not null unique check (telefono ~ '^[0-9]{10}$'),
  creada timestamptz not null default now()
);

-- Nadie puede leer la tabla desde el navegador; solo tu servidor
alter table public.clientas enable row level security;
grant select, insert, update on public.clientas to service_role;
