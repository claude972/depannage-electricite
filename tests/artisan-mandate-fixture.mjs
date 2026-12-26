// Isolated SQL reviews that need assignable artisans. Real eligibility triggers stay enabled.
// Never seed a live mandate. Generated references exist only in the test database.
export async function testMandates(db, ids) {
  await db.exec("update saved_payment_private.checkout_control set live_mode=false");
  await db.query(`insert into public.artisan_mandates(artisan_id,live,session_id,customer_id,method_id,mandate_id,accepted_at)
    select id,false,'cs_test_'||id,'cus_test_'||id,'pm_test_'||id,'mandate_test_'||id,now()
    from public.profiles where id=any($1::uuid[]) and role='artisan'`, [ids]);
}
