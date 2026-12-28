-- Tighten access to the per-user storage aggregate.
--
-- `user_uploaded_bytes` is only called by the edge API with the service-role
-- client (GET /api/me/storage and the upload-finalize quota check). Granting
-- EXECUTE to `authenticated` let any signed-in user query another user's
-- storage total directly, so keep it service-role only.
revoke execute on function public.user_uploaded_bytes(uuid) from public, anon, authenticated;
grant execute on function public.user_uploaded_bytes(uuid) to service_role;
