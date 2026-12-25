SET lock_timeout = '5s';

-- New objects created by postgres in public start closed to signed-in users
-- (docs/adr/033-member-access-boundary.md). Existing objects keep their grants and
-- service_role keeps its defaults. A migration that adds a table or function members
-- need must grant it by name; supabase/tests/anon_access_contract.sql Section 5 proves it.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM authenticated;
