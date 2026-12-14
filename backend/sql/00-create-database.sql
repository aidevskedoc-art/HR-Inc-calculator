-- One-time setup, run by a DBA as the PostgreSQL superuser:
--   psql -U postgres -f sql/00-create-database.sql
--
-- Creates the application's OWN limited login and its database. The app runs
-- as reimb_app, never as postgres: if the app were ever compromised, the
-- attacker gets this one database, not the whole server.
--
-- Replace the password before running, and put the same value in backend/.env.

CREATE ROLE reimb_app WITH LOGIN PASSWORD 'CHANGE-ME-STRONG-PASSWORD'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

CREATE DATABASE insurance_reimbursement OWNER reimb_app ENCODING 'UTF8';

-- Nobody else may connect to it by default.
REVOKE ALL ON DATABASE insurance_reimbursement FROM PUBLIC;
GRANT CONNECT ON DATABASE insurance_reimbursement TO reimb_app;
