-- Seuls les clients enregistrés (et l'équipe) peuvent se connecter.
-- Sans cette règle, n'importe quelle adresse e-mail pouvait demander un lien
-- de connexion et obtenir un compte vide.
-- Une adresse est acceptée si :
--   - une fiche client existe avec cet e-mail (créée par l'équipe), ou
--   - c'est une adresse de l'équipe (Maxence, Mike, Delphine).
-- Les comptes déjà créés ne sont pas touchés.

create or replace function public.refuser_inconnus() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if lower(new.email) in ('maxence.pipart@gmail.com', 'mackerprod@gmail.com', 'studee.photographie@gmail.com') then
    return new;
  end if;
  if exists (select 1 from public.clients c where lower(c.email) = lower(new.email)) then
    return new;
  end if;
  raise exception 'ADRESSE_INCONNUE' using errcode = 'P0001';
end;
$$;

revoke execute on function public.refuser_inconnus() from public, anon, authenticated;

drop trigger if exists refuser_inconnus on auth.users;
create trigger refuser_inconnus
  before insert on auth.users
  for each row execute function public.refuser_inconnus();
