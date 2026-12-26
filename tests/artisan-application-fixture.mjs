// For the SQL reviews of other subjects: their fixture applications (made-up SIRET, no document) are
// taken as complete. The SIRET key and the three required documents have their own review
// (sql-artisan-application-requirements-review.mjs). Call it once every migration has run.
export async function completeApplications(db) {
  await db.exec(`do $$ begin
    if to_regprocedure('public.artisan_application_blockers(uuid,boolean)') is not null then
      execute 'create or replace function public.artisan_application_blockers(p_user_id uuid,p_with_siret boolean default true) returns text[] language sql stable set search_path='''' as ''select array[]::text[]''';
    end if;
  end $$;`);
}
